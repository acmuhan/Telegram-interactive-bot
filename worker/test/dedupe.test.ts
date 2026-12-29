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
    expect(await repo.claimUpdate(9001)).toBe("claimed");
    expect(await repo.claimUpdate(9001)).toBe("in_progress");
  });

  it("returns 503 when Telegram retries an update that is still processing", async () => {
    const repo = new Repo(env.DB, -100123);
    expect(await repo.claimUpdate(9002)).toBe("claimed");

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
      `INSERT INTO processed_update (update_id, processed_at, status) VALUES (?, ?, 'processing')`,
    )
      .bind(9003, staleAt)
      .run();

    expect(await repo.claimUpdate(9003)).toBe("claimed");
    expect(await repo.claimUpdate(9003)).toBe("in_progress");
  });

  it("treats a completed update as a duplicate", async () => {
    const repo = new Repo(env.DB, -100123);
    expect(await repo.claimUpdate(9004)).toBe("claimed");
    await repo.completeUpdate(9004);
    expect(await repo.claimUpdate(9004)).toBe("duplicate");
  });
});
