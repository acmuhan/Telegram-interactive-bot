import { describe, expect, it } from "vitest";
import { banListMarkup, captchaMarkup, userOpsMarkup } from "../src/markup";
import type { UserRow } from "../src/db/types";

const baseUser: UserRow = {
  id: 1,
  user_id: 42,
  first_name: "Ada",
  last_name: null,
  username: "ada",
  is_premium: 0,
  updated_at: null,
  first_seen_at: null,
  last_message_at: null,
  message_thread_id: 0,
  is_banned: 0,
  banned_at: null,
  banned_by: null,
  ban_reason: null,
  admin_note: null,
};

describe("markup", () => {
  it("shows ban for active users and unban for banned users", () => {
    const active = userOpsMarkup(baseUser);
    expect(active.inline_keyboard[0]?.[1]?.callback_data).toBe("admin:op:ban:42");
    const banned = userOpsMarkup({ ...baseUser, is_banned: 1 });
    expect(banned.inline_keyboard[0]?.[1]?.callback_data).toBe("admin:op:unban:42");
  });

  it("paginates the ban list", () => {
    const first = banListMarkup(0, 10, 25);
    expect(first.inline_keyboard[0]?.some((btn) => btn.callback_data === "admin:banlist:10")).toBe(true);
    const last = banListMarkup(20, 5, 25);
    expect(last.inline_keyboard[0]?.some((btn) => btn.callback_data === "admin:banlist:10")).toBe(true);
  });

  it("chunks captcha options into rows of five", () => {
    const markup = captchaMarkup(7, ["1", "2", "3", "4", "5", "6"], 1000);
    expect(markup.inline_keyboard[0]).toHaveLength(5);
    expect(markup.inline_keyboard[1]).toHaveLength(1);
    expect(markup.inline_keyboard.at(-1)?.[0]?.text).toBe("刷新验证题");
  });
});
