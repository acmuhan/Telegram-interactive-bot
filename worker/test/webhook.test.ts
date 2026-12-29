import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { applyMigrations } from "./apply-migrations";

describe("webhook", () => {
  beforeAll(async () => {
    await applyMigrations();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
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

  it("handles a verified update once even if Telegram retries it", async () => {
    let sendCount = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (String(input).includes("/sendMessage")) {
        sendCount += 1;
      }
      return Response.json({
        ok: true,
        result: { message_id: 10, date: 1, chat: { id: 777, type: "private" } },
      });
    });

    const body = JSON.stringify({
      update_id: 42,
      message: {
        message_id: 1,
        date: 1,
        chat: { id: 777, type: "private" },
        from: { id: 777, first_name: "Lin" },
        text: "/start",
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
    expect(sendCount).toBe(1);
    const row = await env.DB.prepare("SELECT status FROM processed_update WHERE update_id = 42").first<{
      status: string;
    }>();
    expect(row?.status).toBe("done");
  });
});
