import { describe, expect, it } from "vitest";
import { TelegramError } from "../src/telegram/client";

describe("telegram retry classification", () => {
  it("treats 429 and 5xx as retryable", () => {
    expect(new TelegramError("slow", 429, 3).isRetryable).toBe(true);
    expect(new TelegramError("down", 502).isRetryable).toBe(true);
    expect(new TelegramError("bad", 400).isRetryable).toBe(false);
  });
});
