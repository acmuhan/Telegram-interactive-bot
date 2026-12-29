import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { Repo } from "../src/db/repo";
import { applyMigrations } from "./apply-migrations";

describe("update dedupe", () => {
  beforeAll(async () => {
    await applyMigrations();
  });

  it("returns in_progress for a fresh processing claim", async () => {
    const repo = new Repo(env.DB, -100123);
    const first = await repo.claimUpdate(9001);
    expect(first.result).toBe("claimed");
    expect((await repo.claimUpdate(9001)).result).toBe("in_progress");
  });

  it("returns 503 when Telegram retries an update that is still processing", async () => {
    const repo = new Repo(env.DB, -100123);
    expect((await repo.claimUpdate(9002)).result).toBe("claimed");

    const response = await exports.default.fetch("https://example.com/telegram", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": "test-webhook-secret",
      },
      body: JSON.stringify({ update_id: 9002 }),
    });
    expect(response.status).toBe(503);
  });

  it("takes over a stale processing claim only once", async () => {
    const repo = new Repo(env.DB, -100123);
    const staleAt = new Date(Date.now() - 120_000).toISOString();
    await env.DB.prepare(
      `INSERT INTO processed_update (update_id, processed_at, status, claim_token) VALUES (?, ?, 'processing', ?)`,
    )
      .bind(9003, staleAt, "old-token")
      .run();

    expect((await repo.claimUpdate(9003)).result).toBe("claimed");
    expect((await repo.claimUpdate(9003)).result).toBe("in_progress");
  });

  it("treats a completed update as a duplicate", async () => {
    const repo = new Repo(env.DB, -100123);
    const claim = await repo.claimUpdate(9004);
    expect(claim.result).toBe("claimed");
    if (claim.result === "claimed") {
      await repo.completeUpdate(9004, claim.token);
    }
    expect((await repo.claimUpdate(9004)).result).toBe("duplicate");
  });

  it("does not complete or release a claim with the wrong token", async () => {
    const repo = new Repo(env.DB, -100123);
    const claim = await repo.claimUpdate(9005);
    expect(claim.result).toBe("claimed");
    await repo.completeUpdate(9005, "wrong-token");
    await repo.releaseUpdate(9005, "wrong-token");
    const row = await env.DB.prepare(`SELECT status FROM processed_update WHERE update_id = 9005`).first<{
      status: string;
    }>();
    expect(row?.status).toBe("processing");
  });

  it("reclaims a failed update immediately and marks the retry", async () => {
    const repo = new Repo(env.DB, -100123);
    const claim = await repo.claimUpdate(9007);
    expect(claim.result).toBe("claimed");
    if (claim.result === "claimed") {
      await repo.failUpdate(9007, claim.token);
    }
    const retry = await repo.claimUpdate(9007);
    expect(retry).toMatchObject({ result: "claimed", retryOfFailed: true });
  });

  it("cleans up stale failed update rows", async () => {
    const repo = new Repo(env.DB, -100123);
    const staleAt = new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString();
    await env.DB.prepare(
      `INSERT INTO processed_update (update_id, processed_at, status, claim_token) VALUES (?, ?, 'failed', NULL)`,
    )
      .bind(9008, staleAt)
      .run();
    await repo.cleanupProcessedUpdates(new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString());
    const row = await env.DB.prepare(`SELECT status FROM processed_update WHERE update_id = 9008`).first();
    expect(row).toBeNull();
  });

  it("reclaims when the conflicting row disappears before the follow-up read", async () => {
    const repo = new Repo(env.DB, -100123);
    await env.DB.prepare(
      `INSERT INTO processed_update (update_id, processed_at, status, claim_token) VALUES (?, ?, 'processing', ?)`,
    )
      .bind(9006, new Date().toISOString(), "temp")
      .run();
    await env.DB.prepare(`DELETE FROM processed_update WHERE update_id = 9006`).run();
    expect((await repo.claimUpdate(9006)).result).toBe("claimed");
  });
});
