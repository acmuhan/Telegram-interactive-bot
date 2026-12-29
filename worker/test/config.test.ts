import { describe, expect, it } from "vitest";
import { parseBool, parseIntEnv, parseIntList, validateBotToken } from "../src/config";
import { parseCommand } from "../src/commands";
import { escapeHtml } from "../src/html";

describe("config parsing", () => {
  it("parses truthy flag values used by the Python bot", () => {
    expect(parseBool("TRUE")).toBe(true);
    expect(parseBool("yes")).toBe(true);
    expect(parseBool("FALSE")).toBe(false);
    expect(parseBool(undefined, true)).toBe(true);
  });

  it("parses integer env values and admin id lists", () => {
    expect(parseIntEnv("MESSAGE_INTERVAL", "5", 1)).toBe(5);
    expect(parseIntEnv("MESSAGE_INTERVAL", undefined, 5)).toBe(5);
    expect(parseIntList("ADMIN_USER_IDS", "1, 2,3")).toEqual([1, 2, 3]);
  });

  it("rejects malformed bot tokens", () => {
    expect(() => validateBotToken("123:123:ABC")).toThrow(/BOT_TOKEN/);
    expect(validateBotToken("123456789:abcdefghijklmnopqrstuvwxyz")).toBe(
      "123456789:abcdefghijklmnopqrstuvwxyz",
    );
  });
});

describe("command parsing", () => {
  it("strips bot username suffixes and splits args", () => {
    expect(parseCommand("/ban@SomeBot 42 广告")).toEqual({
      name: "ban",
      args: ["42", "广告"],
      targetBot: "SomeBot",
    });
    expect(parseCommand("hello")).toBeNull();
  });
});

describe("html", () => {
  it("escapes markup", () => {
    expect(escapeHtml(`<b>"x"&`)).toBe("&lt;b&gt;&quot;x&quot;&amp;");
  });
});
