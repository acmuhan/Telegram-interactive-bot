import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { Repo } from "../src/db/repo";
import { applyMigrations } from "./apply-migrations";

describe("repo", () => {
  beforeAll(async () => {
    await applyMigrations();
  });

  it("stores users, bans, notes, and reply maps", async () => {
    const repo = new Repo(env.DB, -100123);
    await repo.upsertUser({
      id: 1001,
      first_name: "Ada",
      last_name: "Lovelace",
      username: "ada",
      is_premium: true,
    });
    const user = await repo.getUserById(1001);
    expect(user?.username).toBe("ada");
    expect(user?.is_premium).toBe(1);

    await repo.setUserTopic(1001, 77);
    await repo.setThreadStatus(77, "opened");
    expect(await repo.getThreadStatus(77)).toBe("opened");
    expect((await repo.getUserByThread(77))?.user_id).toBe(1001);

    await repo.saveMessageMap(1001, 10, 20);
    expect(await repo.findGroupReplyId(1001, 10)).toBe(20);
    expect(await repo.findUserReplyId(20)).toBe(10);

    await repo.setUserNote(1001, "vip");
    expect((await repo.getUserById(1001))?.admin_note).toBe("vip");

    await repo.setUserBan(1001, true, 1, "spam");
    expect(await repo.countBannedUsers()).toBeGreaterThanOrEqual(1);
    const banned = await repo.getBannedUsers(0, 10);
    expect(banned.some((row) => row.user_id === 1001)).toBe(true);

    await repo.setUserBan(1001, false, 1, null);
    expect((await repo.getUserById(1001))?.is_banned).toBe(0);
  });

  it("restores last_message_time only when this request still owns the value", async () => {
    const repo = new Repo(env.DB, -100123);
    await repo.touchLastMessageTime(1002, 10);
    await repo.touchLastMessageTime(1002, 20);
    await repo.restoreLastMessageTime(1002, 10, 5);
    expect((await repo.getRuntime(1002)).last_message_time).toBe(20);
    await repo.restoreLastMessageTime(1002, 20, 5);
    expect((await repo.getRuntime(1002)).last_message_time).toBe(5);
  });
});
