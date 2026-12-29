import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AppContext } from "../src/app";
import { loadConfig } from "../src/config";
import { Repo } from "../src/db/repo";
import { BROADCAST_BATCH_SIZE, processBroadcastBatch } from "../src/jobs/broadcast";
import { processClearJob } from "../src/jobs/clear";
import { closeIdleTopics, IDLE_CLOSE_BATCH_SIZE } from "../src/jobs/idle-close";
import { createLogger } from "../src/log";
import { TelegramError } from "../src/telegram/client";
import type { TelegramClient } from "../src/telegram/client";
import { applyMigrations } from "./apply-migrations";

const ADMIN_GROUP_ID = -1000000000000;

describe("telegram retry classification", () => {
  it("treats 429 and 5xx as retryable", () => {
    expect(new TelegramError("slow", 429, 3).isRetryable).toBe(true);
    expect(new TelegramError("down", 502).isRetryable).toBe(true);
    expect(new TelegramError("bad", 400).isRetryable).toBe(false);
  });
});

describe("background jobs", () => {
  beforeAll(async () => {
    await applyMigrations();
  });

  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM "user"`),
      env.DB.prepare(`DELETE FROM formn_status`),
      env.DB.prepare(`DELETE FROM broadcast_job`),
      env.DB.prepare(`DELETE FROM clear_job`),
      env.DB.prepare(`DELETE FROM pending_media_group`),
      env.DB.prepare(`DELETE FROM maintenance_state`),
    ]);
  });

  it("keeps idle-close and broadcast batches under the free-plan cap", () => {
    expect(IDLE_CLOSE_BATCH_SIZE).toBe(5);
    expect(BROADCAST_BATCH_SIZE).toBe(12);
  });

  it("saves the idle-close cursor and stops the batch on 429", async () => {
    await seedIdleUser(5101, 201);
    await seedIdleUser(5102, 202);
    const closed: number[] = [];
    const ctx = jobContext({
      closeForumTopic: async (_chatId: number, threadId: number) => {
        if (threadId === 202) {
          throw new TelegramError("Too Many Requests", 429, 4);
        }
        closed.push(threadId);
      },
      sendMessage: async () => ({ message_id: 1 }),
    });

    await expect(closeIdleTopics(ctx)).rejects.toMatchObject({ errorCode: 429 });
    expect(closed).toEqual([201]);
    expect(await ctx.repo.getMaintenanceFlag("idle_close_cursor")).toBe("5101");
    expect(await ctx.repo.getMaintenanceFlag("idle_close_continue")).toBe("1");
    expect(await ctx.repo.getThreadStatus(201)).toBe("closed");
    expect(await ctx.repo.getThreadStatus(202)).toBe("opened");
  });

  it("resets consecutive idle-close failures after a success", async () => {
    await seedIdleUser(5201, 301);
    await seedIdleUser(5202, 302);
    await seedIdleUser(5203, 303);
    await seedIdleUser(5204, 304);
    await seedIdleUser(5205, 305);
    const attempted: number[] = [];
    const ctx = jobContext({
      closeForumTopic: async (_chatId: number, threadId: number) => {
        attempted.push(threadId);
        if (threadId !== 303) {
          throw new TelegramError("temporary", 500);
        }
      },
      sendMessage: async () => ({ message_id: 1 }),
    });

    await closeIdleTopics(ctx);
    expect(attempted).toEqual([301, 302, 303, 304, 305]);
    expect(await ctx.repo.getThreadStatus(303)).toBe("closed");
  });

  it("does not count idle-close notify failures as close failures", async () => {
    await seedIdleUser(5301, 401);
    await seedIdleUser(5302, 402);
    await seedIdleUser(5303, 403);
    const ctx = jobContext({
      closeForumTopic: async () => undefined,
      sendMessage: async () => {
        throw new TelegramError("blocked", 403);
      },
    });

    await closeIdleTopics(ctx);
    expect(await ctx.repo.getThreadStatus(401)).toBe("closed");
    expect(await ctx.repo.getThreadStatus(402)).toBe("closed");
    expect(await ctx.repo.getThreadStatus(403)).toBe("closed");
  });

  it("does not write idle-close continuation when the feature is disabled", async () => {
    const ctx = jobContext({}, { idleCloseHours: 0 });
    await ctx.repo.setMaintenanceFlag("idle_close_continue", "keep");
    await closeIdleTopics(ctx);
    expect(await ctx.repo.getMaintenanceFlag("idle_close_continue")).toBe("keep");
  });

  it("saves broadcast progress and stops on 429 without advancing the cursor", async () => {
    await seedBroadcastUser(6101);
    await seedBroadcastUser(6102);
    const jobId = await new Repo(env.DB, ADMIN_GROUP_ID).enqueueBroadcast(ADMIN_GROUP_ID, 9);
    const copied: number[] = [];
    const ctx = jobContext({
      copyMessage: async (params: { chat_id: number }) => {
        if (params.chat_id === 6102) {
          throw new TelegramError("Too Many Requests", 429, 3);
        }
        copied.push(params.chat_id);
        return { message_id: 1 };
      },
    });

    await expect(processBroadcastBatch(ctx)).rejects.toMatchObject({ errorCode: 429 });
    expect(copied).toEqual([6101]);
    const job = await env.DB.prepare(`SELECT cursor_user_id, success_count, status FROM broadcast_job WHERE id = ?`)
      .bind(jobId)
      .first<{ cursor_user_id: number; success_count: number; status: string }>();
    expect(job?.cursor_user_id).toBe(6101);
    expect(job?.success_count).toBe(1);
    expect(job?.status).toBe("running");
  });

  it("releases the /clear lease on completion and resets offset on re-enqueue", async () => {
    const repo = new Repo(env.DB, ADMIN_GROUP_ID);
    await repo.enqueueClearJob(7101, 20);
    await repo.updateClearJob(7101, 8, "pending");
    expect(await repo.claimClearJob(7101, 55_000)).toBe(true);
    const leased = await env.DB.prepare(`SELECT lease_until FROM clear_job WHERE user_id = ?`)
      .bind(7101)
      .first<{ lease_until: number }>();
    await repo.enqueueClearJob(7101, 30);
    const reset = await env.DB.prepare(
      `SELECT next_offset, max_message_id, lease_until, status FROM clear_job WHERE user_id = ?`,
    )
      .bind(7101)
      .first<{ next_offset: number; max_message_id: number; lease_until: number; status: string }>();
    expect(reset?.next_offset).toBe(0);
    expect(reset?.max_message_id).toBe(30);
    expect(reset?.status).toBe("pending");
    expect(reset?.lease_until).toBe(leased?.lease_until);
    expect((reset?.lease_until ?? 0) > Date.now()).toBe(true);
    await repo.releaseClearLease(7101);

    const ctx = jobContext({
      deleteMessages: async () => true,
    });
    await processClearJob(ctx, 7101, 0, 30);
    const done = await env.DB.prepare(
      `SELECT status, lease_until FROM clear_job WHERE user_id = ?`,
    )
      .bind(7101)
      .first<{ status: string; lease_until: number }>();
    expect(done?.status).toBe("done");
    expect(done?.lease_until).toBe(0);
  });

  it("orders due media groups by attempts so failing albums do not starve others", async () => {
    const repo = new Repo(env.DB, ADMIN_GROUP_ID);
    const now = Date.now();
    await repo.upsertPendingMediaGroup({
      name: "album-old-failing",
      from_chat_id: 1,
      target_id: 2,
      media_group_id: "a",
      direction: "u2a",
      due_at: now - 10_000,
    });
    await repo.upsertPendingMediaGroup({
      name: "album-fresh",
      from_chat_id: 3,
      target_id: 4,
      media_group_id: "b",
      direction: "u2a",
      due_at: now - 1_000,
    });
    await repo.bumpMediaGroupAttempt("album-old-failing", now - 10_000);
    const due = await repo.dueMediaGroups(now, 8);
    expect(due.map((row) => row.name)).toEqual(["album-fresh", "album-old-failing"]);
  });
});

async function seedIdleUser(userId: number, threadId: number): Promise<void> {
  const stale = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  await env.DB.prepare(
    `INSERT INTO "user" (user_id, first_name, message_thread_id, last_message_at, is_banned)
     VALUES (?, 'Idle', ?, ?, 0)`,
  )
    .bind(userId, threadId, stale)
    .run();
  await env.DB.prepare(
    `INSERT INTO formn_status (chat_id, message_thread_id, status) VALUES (?, ?, 'opened')`,
  )
    .bind(ADMIN_GROUP_ID, threadId)
    .run();
}

async function seedBroadcastUser(userId: number): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO "user" (user_id, first_name, message_thread_id, is_banned) VALUES (?, 'Fan', 0, 0)`,
  )
    .bind(userId)
    .run();
}

function jobContext(
  telegram: Record<string, unknown>,
  configOverrides: { idleCloseHours?: number } = {},
): AppContext {
  const config = {
    ...loadConfig(env),
    idleCloseHours: configOverrides.idleCloseHours ?? 1,
    adminGroupId: ADMIN_GROUP_ID,
  };
  return {
    env,
    config,
    repo: new Repo(env.DB, ADMIN_GROUP_ID),
    telegram: telegram as unknown as TelegramClient,
    logger: createLogger("ERROR"),
  };
}
