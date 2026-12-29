import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { applyMigrations } from "./apply-migrations";

describe("webhook", () => {
  beforeAll(async () => {
    await applyMigrations();
  });

  it("exposes a health endpoint", async () => {
    const response = await exports.default.fetch("https://example.com/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, service: "telegram-interactive-bot" });
  });

  it("rejects webhook calls without the Telegram secret header", async () => {
    const response = await exports.default.fetch("https://example.com/telegram", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ update_id: 1 }),
    });
    expect(response.status).toBe(401);
  });

  it("accepts a verified webhook and ignores duplicate update ids", async () => {
    const body = JSON.stringify({
      update_id: 42,
      message: {
        message_id: 1,
        date: 1,
        chat: { id: 99, type: "channel" },
        from: { id: 99, first_name: "Ignored" },
        text: "noop",
      },
    });
    const headers = {
      "content-type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": "test-webhook-secret",
    };
    const first = await exports.default.fetch("https://example.com/telegram", {
      method: "POST",
      headers,
      body,
    });
    expect(first.status).toBe(200);
    const second = await exports.default.fetch("https://example.com/telegram", {
      method: "POST",
      headers,
      body,
    });
    expect(second.status).toBe(200);
    const row = await env.DB.prepare("SELECT update_id FROM processed_update WHERE update_id = 42").first<{
      update_id: number;
    }>();
    expect(row?.update_id).toBe(42);
  });
});
