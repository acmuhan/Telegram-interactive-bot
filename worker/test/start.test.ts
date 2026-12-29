import { exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { applyMigrations } from "./apply-migrations";

describe("user /start", () => {
  beforeAll(async () => {
    await applyMigrations();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("greets a private user and offers captcha", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, body });
      return Response.json({
        ok: true,
        result: { message_id: 10, date: 1, chat: { id: 555, type: "private" } },
      });
    });

    const response = await exports.default.fetch("https://example.com/telegram", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": "test-webhook-secret",
      },
      body: JSON.stringify({
        update_id: 9001,
        message: {
          message_id: 1,
          date: 1,
          chat: { id: 555, type: "private" },
          from: { id: 555, first_name: "Lin", username: "lin" },
          text: "/start",
        },
      }),
    });

    expect(response.status).toBe(200);
    const send = calls.find((call) => call.url.includes("/sendMessage"));
    expect(send?.body.text).toContain("安全验证");
    expect(JSON.stringify(send?.body.reply_markup)).toContain("captcha:555:refresh:0");
  });
});
