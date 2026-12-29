import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { applyMigrations } from "./apply-migrations";

const ADMIN_GROUP_ID = -1000000000000;

describe("forward retry after rate limit", () => {
  beforeAll(async () => {
    await applyMigrations();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("forwards a redelivered update after a retryable 429 within MESSAGE_INTERVAL", async () => {
    const userId = 4242;
    const threadId = 88;
    await env.DB.prepare(
      `INSERT INTO "user" (user_id, first_name, message_thread_id, is_banned)
       VALUES (?, 'Lin', ?, 0)`,
    )
      .bind(userId, threadId)
      .run();
    await env.DB.prepare(
      `INSERT INTO formn_status (chat_id, message_thread_id, status) VALUES (?, ?, 'opened')`,
    )
      .bind(ADMIN_GROUP_ID, threadId)
      .run();
    await env.DB.prepare(`INSERT INTO user_runtime (user_id, is_human) VALUES (?, 1)`).bind(userId).run();

    let copyAttempts = 0;
    const sentTexts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (url.includes("/copyMessage")) {
        copyAttempts += 1;
        if (copyAttempts === 1) {
          return Response.json({
            ok: false,
            error_code: 429,
            description: "Too Many Requests: retry after 10",
            parameters: { retry_after: 10 },
          });
        }
        return Response.json({ ok: true, result: { message_id: 501 } });
      }
      if (url.includes("/sendMessage") && typeof body.text === "string") {
        sentTexts.push(body.text);
      }
      return Response.json({
        ok: true,
        result: { message_id: 10, date: 1, chat: { id: userId, type: "private" } },
      });
    });

    const payload = {
      update_id: 4242001,
      message: {
        message_id: 17,
        date: 1,
        chat: { id: userId, type: "private" },
        from: { id: userId, first_name: "Lin" },
        text: "hello support",
      },
    };
    const headers = {
      "content-type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": "test-webhook-secret",
    };

    const first = await exports.default.fetch("https://example.com/telegram", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    expect(first.status).toBe(503);
    const failed = await env.DB.prepare(`SELECT status FROM processed_update WHERE update_id = ?`)
      .bind(payload.update_id)
      .first<{ status: string }>();
    expect(failed?.status).toBe("failed");
    const afterFail = await env.DB.prepare(
      `SELECT last_message_time FROM user_runtime WHERE user_id = ?`,
    )
      .bind(userId)
      .first<{ last_message_time: number | null }>();
    expect(afterFail?.last_message_time ?? null).toBeNull();

    const second = await exports.default.fetch("https://example.com/telegram", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    expect(second.status).toBe(200);
    expect(copyAttempts).toBe(2);
    expect(sentTexts.some((text) => text.includes("过于频繁"))).toBe(false);
    const mapped = await env.DB.prepare(
      `SELECT group_chat_message_id FROM message_map WHERE user_id = ? AND user_chat_message_id = ?`,
    )
      .bind(userId, 17)
      .first<{ group_chat_message_id: number }>();
    expect(mapped?.group_chat_message_id).toBe(501);
  });

  it("forwards a retried update after a later message refreshed the rate limit", async () => {
    const userId = 4343;
    const threadId = 89;
    await env.DB.prepare(
      `INSERT INTO "user" (user_id, first_name, message_thread_id, is_banned)
       VALUES (?, 'Lin', ?, 0)`,
    )
      .bind(userId, threadId)
      .run();
    await env.DB.prepare(
      `INSERT INTO formn_status (chat_id, message_thread_id, status) VALUES (?, ?, 'opened')`,
    )
      .bind(ADMIN_GROUP_ID, threadId)
      .run();
    await env.DB.prepare(`INSERT INTO user_runtime (user_id, is_human) VALUES (?, 1)`).bind(userId).run();

    const copiedUserMessages: number[] = [];
    const sentTexts: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (url.includes("/copyMessage")) {
        const userMessageId = Number(body.message_id);
        copiedUserMessages.push(userMessageId);
        if (userMessageId === 21 && copiedUserMessages.filter((id) => id === 21).length === 1) {
          return Response.json({
            ok: false,
            error_code: 429,
            description: "Too Many Requests: retry after 10",
            parameters: { retry_after: 10 },
          });
        }
        return Response.json({ ok: true, result: { message_id: 600 + userMessageId } });
      }
      if (url.includes("/sendMessage") && typeof body.text === "string") {
        sentTexts.push(body.text);
      }
      return Response.json({
        ok: true,
        result: { message_id: 10, date: 1, chat: { id: userId, type: "private" } },
      });
    });

    const headers = {
      "content-type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": "test-webhook-secret",
    };
    const messageA = {
      update_id: 4343001,
      message: {
        message_id: 21,
        date: 1,
        chat: { id: userId, type: "private" },
        from: { id: userId, first_name: "Lin" },
        text: "message A",
      },
    };
    const messageB = {
      update_id: 4343002,
      message: {
        message_id: 22,
        date: 1,
        chat: { id: userId, type: "private" },
        from: { id: userId, first_name: "Lin" },
        text: "message B",
      },
    };

    const firstA = await exports.default.fetch("https://example.com/telegram", {
      method: "POST",
      headers,
      body: JSON.stringify(messageA),
    });
    expect(firstA.status).toBe(503);

    const sendB = await exports.default.fetch("https://example.com/telegram", {
      method: "POST",
      headers,
      body: JSON.stringify(messageB),
    });
    expect(sendB.status).toBe(200);

    const retryA = await exports.default.fetch("https://example.com/telegram", {
      method: "POST",
      headers,
      body: JSON.stringify(messageA),
    });
    expect(retryA.status).toBe(200);
    expect(sentTexts.some((text) => text.includes("过于频繁"))).toBe(false);

    const mapped = await env.DB.prepare(
      `SELECT user_chat_message_id, group_chat_message_id FROM message_map
       WHERE user_id = ? ORDER BY user_chat_message_id ASC`,
    )
      .bind(userId)
      .all<{ user_chat_message_id: number; group_chat_message_id: number }>();
    expect(mapped.results).toEqual([
      { user_chat_message_id: 21, group_chat_message_id: 621 },
      { user_chat_message_id: 22, group_chat_message_id: 622 },
    ]);
  });
});
