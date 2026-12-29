import { nowIso } from "../html";
import type { TelegramUser } from "../telegram/types";
import type {
  BroadcastJobRow,
  MediaGroupRow,
  PendingMediaGroupRow,
  UserRow,
  UserRuntimeRow,
} from "./types";

export class Repo {
  constructor(
    private readonly db: D1Database,
    private readonly adminGroupId: number,
  ) {}

  async upsertUser(user: TelegramUser): Promise<void> {
    const now = nowIso();
    await this.db
      .prepare(
        `INSERT INTO "user" (
           user_id, first_name, last_name, username, is_premium,
           first_seen_at, updated_at, message_thread_id, is_banned
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)
         ON CONFLICT(user_id) DO UPDATE SET
           first_name = excluded.first_name,
           last_name = excluded.last_name,
           username = excluded.username,
           is_premium = excluded.is_premium,
           first_seen_at = COALESCE("user".first_seen_at, excluded.first_seen_at),
           updated_at = excluded.updated_at`,
      )
      .bind(
        user.id,
        user.first_name,
        user.last_name ?? null,
        user.username ?? null,
        user.is_premium ? 1 : 0,
        now,
        now,
      )
      .run();
  }

  async touchUserActivity(userId: number): Promise<void> {
    await this.db
      .prepare(`UPDATE "user" SET last_message_at = ?, updated_at = ? WHERE user_id = ?`)
      .bind(nowIso(), nowIso(), userId)
      .run();
  }

  async getUserById(userId: number): Promise<UserRow | null> {
    return this.db.prepare(`SELECT * FROM "user" WHERE user_id = ?`).bind(userId).first<UserRow>();
  }

  async getUserByThread(threadId: number): Promise<UserRow | null> {
    return this.db
      .prepare(`SELECT * FROM "user" WHERE message_thread_id = ?`)
      .bind(threadId)
      .first<UserRow>();
  }

  async getUserByUsername(username: string): Promise<UserRow | null> {
    const handle = username.replace(/^@/, "").trim();
    if (!handle) {
      return null;
    }
    return this.db
      .prepare(`SELECT * FROM "user" WHERE lower(username) = lower(?)`)
      .bind(handle)
      .first<UserRow>();
  }

  async setUserTopic(userId: number, threadId: number): Promise<void> {
    await this.db
      .prepare(`UPDATE "user" SET message_thread_id = ?, updated_at = ? WHERE user_id = ?`)
      .bind(threadId, nowIso(), userId)
      .run();
  }

  async resetUserTopic(userId: number): Promise<void> {
    await this.setUserTopic(userId, 0);
  }

  async getThreadStatus(threadId: number): Promise<string> {
    const row = await this.db
      .prepare(`SELECT status FROM formn_status WHERE chat_id = ? AND message_thread_id = ?`)
      .bind(this.adminGroupId, threadId)
      .first<{ status: string }>();
    return row?.status ?? "opened";
  }

  async setThreadStatus(threadId: number, status: string): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO formn_status (chat_id, message_thread_id, status)
         VALUES (?, ?, ?)
         ON CONFLICT(chat_id, message_thread_id) DO UPDATE SET status = excluded.status`,
      )
      .bind(this.adminGroupId, threadId, status)
      .run();
  }

  async saveMessageMap(userId: number, userMessageId: number, groupMessageId: number): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO message_map (user_chat_message_id, group_chat_message_id, user_id, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(userMessageId, groupMessageId, userId, nowIso())
      .run();
  }

  async findGroupReplyId(userId: number, userMessageId: number): Promise<number | null> {
    const row = await this.db
      .prepare(
        `SELECT group_chat_message_id FROM message_map
         WHERE user_id = ? AND user_chat_message_id = ? ORDER BY id DESC LIMIT 1`,
      )
      .bind(userId, userMessageId)
      .first<{ group_chat_message_id: number }>();
    return row?.group_chat_message_id ?? null;
  }

  async findUserReplyId(groupMessageId: number): Promise<number | null> {
    const row = await this.db
      .prepare(
        `SELECT user_chat_message_id FROM message_map
         WHERE group_chat_message_id = ? ORDER BY id DESC LIMIT 1`,
      )
      .bind(groupMessageId)
      .first<{ user_chat_message_id: number }>();
    return row?.user_chat_message_id ?? null;
  }

  async saveMediaGroupMessage(
    chatId: number,
    messageId: number,
    mediaGroupId: string,
    captionHtml: string | null,
  ): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR IGNORE INTO media_group_message
           (chat_id, message_id, media_group_id, caption_html, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(chatId, messageId, mediaGroupId, captionHtml, nowIso())
      .run();
  }

  async getMediaGroupMessages(chatId: number, mediaGroupId: string): Promise<MediaGroupRow[]> {
    const result = await this.db
      .prepare(
        `SELECT * FROM media_group_message
         WHERE chat_id = ? AND media_group_id = ? AND delivered = 0
         ORDER BY message_id ASC`,
      )
      .bind(chatId, mediaGroupId)
      .all<MediaGroupRow>();
    return result.results ?? [];
  }

  async markMediaGroupDelivered(chatId: number, messageIds: number[]): Promise<void> {
    for (const messageId of messageIds) {
      await this.db
        .prepare(`UPDATE media_group_message SET delivered = 1 WHERE chat_id = ? AND message_id = ?`)
        .bind(chatId, messageId)
        .run();
    }
  }

  async countUndeliveredMediaGroup(chatId: number, mediaGroupId: string): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM media_group_message
         WHERE chat_id = ? AND media_group_id = ? AND delivered = 0`,
      )
      .bind(chatId, mediaGroupId)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async getUserMessageIds(
    userId: number,
    offset = 0,
    limit?: number,
    maxMessageId?: number,
  ): Promise<number[]> {
    const maxFilter = maxMessageId === undefined ? "" : " AND user_chat_message_id <= ?";
    const sql = `SELECT user_chat_message_id FROM message_map
               WHERE user_id = ?${maxFilter} ORDER BY id ASC${limit === undefined ? "" : " LIMIT ? OFFSET ?"}`;
    const binds: number[] = [userId];
    if (maxMessageId !== undefined) {
      binds.push(maxMessageId);
    }
    if (limit !== undefined) {
      binds.push(limit, offset);
    }
    const result = await this.db.prepare(sql).bind(...binds).all<{ user_chat_message_id: number }>();
    return (result.results ?? []).map((row) => row.user_chat_message_id);
  }

  async maxUserMessageId(userId: number): Promise<number> {
    const row = await this.db
      .prepare(`SELECT MAX(user_chat_message_id) AS n FROM message_map WHERE user_id = ?`)
      .bind(userId)
      .first<{ n: number | null }>();
    return row?.n ?? 0;
  }

  async enqueueClearJob(userId: number, maxMessageId: number): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO clear_job (user_id, next_offset, status, max_message_id, lease_until)
         VALUES (?, 0, 'pending', ?, 0)
         ON CONFLICT(user_id) DO UPDATE SET
           status = 'pending',
           next_offset = 0,
           max_message_id = excluded.max_message_id,
           lease_until = CASE
             WHEN clear_job.lease_until > ? THEN clear_job.lease_until
             ELSE 0
           END`,
      )
      .bind(userId, maxMessageId, Date.now())
      .run();
  }

  async getPendingClearJob(): Promise<{
    user_id: number;
    next_offset: number;
    max_message_id: number;
  } | null> {
    return this.db
      .prepare(
        `SELECT user_id, next_offset, max_message_id FROM clear_job
         WHERE status = 'pending' AND lease_until < ?
         ORDER BY user_id ASC LIMIT 1`,
      )
      .bind(Date.now())
      .first<{ user_id: number; next_offset: number; max_message_id: number }>();
  }

  async claimClearJob(userId: number, leaseMs: number): Promise<boolean> {
    const result = await this.db
      .prepare(
        `UPDATE clear_job SET lease_until = ?
         WHERE user_id = ? AND status = 'pending' AND lease_until < ?`,
      )
      .bind(Date.now() + leaseMs, userId, Date.now())
      .run();
    return (result.meta.changes ?? 0) === 1;
  }

  async releaseClearLease(userId: number): Promise<void> {
    await this.db.prepare(`UPDATE clear_job SET lease_until = 0 WHERE user_id = ?`).bind(userId).run();
  }

  async updateClearJob(userId: number, nextOffset: number, status: string): Promise<void> {
    await this.db
      .prepare(
        `UPDATE clear_job SET next_offset = ?, status = ?, lease_until = CASE WHEN ? = 'done' THEN 0 ELSE lease_until END
         WHERE user_id = ?`,
      )
      .bind(nextOffset, status, status, userId)
      .run();
  }

  async setMaintenanceFlag(key: string, value: string): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO maintenance_state (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .bind(key, value)
      .run();
  }

  async getMaintenanceFlag(key: string): Promise<string | null> {
    const row = await this.db
      .prepare(`SELECT value FROM maintenance_state WHERE key = ?`)
      .bind(key)
      .first<{ value: string }>();
    return row?.value ?? null;
  }

  async countAllUsers(): Promise<number> {
    const row = await this.db.prepare(`SELECT COUNT(*) AS n FROM "user"`).first<{ n: number }>();
    return row?.n ?? 0;
  }

  async countBannedUsers(): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS n FROM "user" WHERE is_banned = 1`)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async getBannedUsers(offset: number, limit: number): Promise<UserRow[]> {
    const result = await this.db
      .prepare(
        `SELECT * FROM "user" WHERE is_banned = 1
         ORDER BY banned_at IS NULL, banned_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(limit, Math.max(offset, 0))
      .all<UserRow>();
    return result.results ?? [];
  }

  async setUserNote(userId: number, note: string | null): Promise<UserRow | null> {
    await this.db
      .prepare(`UPDATE "user" SET admin_note = ?, updated_at = ? WHERE user_id = ?`)
      .bind(note, nowIso(), userId)
      .run();
    return this.getUserById(userId);
  }

  async countMessageMaps(): Promise<number> {
    const row = await this.db.prepare(`SELECT COUNT(*) AS n FROM message_map`).first<{ n: number }>();
    return row?.n ?? 0;
  }

  async countUserMessages(userId: number): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS n FROM message_map WHERE user_id = ?`)
      .bind(userId)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async countUsersSince(sinceIso: string): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM "user"
         WHERE first_seen_at IS NOT NULL AND datetime(first_seen_at) >= datetime(?)`,
      )
      .bind(sinceIso)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async countMessagesSince(sinceIso: string): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM message_map
         WHERE created_at IS NOT NULL AND datetime(created_at) >= datetime(?)`,
      )
      .bind(sinceIso)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async countTopicsByStatus(status: string): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS n FROM formn_status WHERE chat_id = ? AND status = ?`)
      .bind(this.adminGroupId, status)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async setUserBan(
    userId: number,
    banned: boolean,
    adminId: number | null,
    reason: string | null,
  ): Promise<UserRow | null> {
    if (banned) {
      await this.db
        .prepare(
          `UPDATE "user"
           SET is_banned = 1, banned_at = ?, banned_by = ?, ban_reason = ?, updated_at = ?
           WHERE user_id = ?`,
        )
        .bind(nowIso(), adminId, reason, nowIso(), userId)
        .run();
    } else {
      await this.db
        .prepare(
          `UPDATE "user"
           SET is_banned = 0, banned_at = NULL, banned_by = NULL, ban_reason = NULL, updated_at = ?
           WHERE user_id = ?`,
        )
        .bind(nowIso(), userId)
        .run();
    }
    return this.getUserById(userId);
  }

  async getIdleOpenTopics(
    idleBeforeIso: string,
    limit?: number,
    afterUserId = 0,
  ): Promise<Array<{ user_id: number; message_thread_id: number }>> {
    const sql = `SELECT u.user_id, u.message_thread_id
         FROM "user" u
         JOIN formn_status f
           ON f.message_thread_id = u.message_thread_id AND f.chat_id = ?
         WHERE u.message_thread_id != 0
           AND f.status = 'opened'
           AND u.last_message_at IS NOT NULL
           AND datetime(u.last_message_at) < datetime(?)
           AND u.user_id > ?
         ORDER BY u.user_id ASC
         ${limit === undefined ? "" : "LIMIT ?"}`;
    const statement = this.db.prepare(sql);
    const result =
      limit === undefined
        ? await statement.bind(this.adminGroupId, idleBeforeIso, afterUserId).all<{
            user_id: number;
            message_thread_id: number;
          }>()
        : await statement.bind(this.adminGroupId, idleBeforeIso, afterUserId, limit).all<{
            user_id: number;
            message_thread_id: number;
          }>();
    return result.results ?? [];
  }

  async getRuntime(userId: number): Promise<UserRuntimeRow> {
    const existing = await this.db
      .prepare(`SELECT * FROM user_runtime WHERE user_id = ?`)
      .bind(userId)
      .first<UserRuntimeRow>();
    if (existing) {
      return existing;
    }
    await this.db.prepare(`INSERT OR IGNORE INTO user_runtime (user_id) VALUES (?)`).bind(userId).run();
    return {
      user_id: userId,
      is_human: 0,
      last_message_time: null,
      captcha_fail_count: 0,
      captcha_block_until: null,
      captcha_state: null,
      captcha_verified_at: null,
      last_captcha_time: null,
    };
  }

  async saveRuntime(row: UserRuntimeRow): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO user_runtime (
           user_id, is_human, last_message_time, captcha_fail_count,
           captcha_block_until, captcha_state, captcha_verified_at, last_captcha_time
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           is_human = excluded.is_human,
           last_message_time = excluded.last_message_time,
           captcha_fail_count = excluded.captcha_fail_count,
           captcha_block_until = excluded.captcha_block_until,
           captcha_state = excluded.captcha_state,
           captcha_verified_at = excluded.captcha_verified_at,
           last_captcha_time = excluded.last_captcha_time`,
      )
      .bind(
        row.user_id,
        row.is_human,
        row.last_message_time,
        row.captcha_fail_count,
        row.captcha_block_until,
        row.captcha_state,
        row.captcha_verified_at,
        row.last_captcha_time,
      )
      .run();
  }

  async claimUpdate(
    updateId: number,
  ): Promise<
    | { result: "claimed"; token: string; retryOfFailed: boolean }
    | { result: "duplicate" | "in_progress" }
  > {
    const token = crypto.randomUUID();
    const inserted = await this.insertClaim(updateId, token);
    if (inserted) {
      return { result: "claimed", token, retryOfFailed: false };
    }
    const existing = await this.db
      .prepare(`SELECT status, processed_at, claim_token FROM processed_update WHERE update_id = ?`)
      .bind(updateId)
      .first<{ status: string; processed_at: string; claim_token: string | null }>();
    if (!existing) {
      // The conflicting row was released between INSERT and SELECT.
      const retried = await this.insertClaim(updateId, token);
      return retried ? { result: "claimed", token, retryOfFailed: false } : { result: "in_progress" };
    }
    if (existing.status === "done") {
      return { result: "duplicate" };
    }
    if (existing.status === "failed") {
      const takeover = await this.db
        .prepare(
          `UPDATE processed_update
           SET status = 'processing', processed_at = ?, claim_token = ?
           WHERE update_id = ? AND status = 'failed'`,
        )
        .bind(nowIso(), token, updateId)
        .run();
      return (takeover.meta.changes ?? 0) === 1
        ? { result: "claimed", token, retryOfFailed: true }
        : { result: "in_progress" };
    }
    const ageMs = Date.now() - Date.parse(existing.processed_at);
    if (!Number.isFinite(ageMs) || ageMs < 60_000) {
      return { result: "in_progress" };
    }
    const takeover = await this.db
      .prepare(
        `UPDATE processed_update
         SET processed_at = ?, claim_token = ?
         WHERE update_id = ? AND status = 'processing' AND processed_at = ?`,
      )
      .bind(nowIso(), token, updateId, existing.processed_at)
      .run();
    return (takeover.meta.changes ?? 0) === 1
      ? { result: "claimed", token, retryOfFailed: true }
      : { result: "in_progress" };
  }

  private async insertClaim(updateId: number, token: string): Promise<boolean> {
    const inserted = await this.db
      .prepare(
        `INSERT OR IGNORE INTO processed_update (update_id, processed_at, status, claim_token)
         VALUES (?, ?, 'processing', ?)`,
      )
      .bind(updateId, nowIso(), token)
      .run();
    return (inserted.meta.changes ?? 0) > 0;
  }

  async cleanupProcessedUpdates(olderThanIso: string): Promise<void> {
    await this.db
      .prepare(
        `DELETE FROM processed_update
         WHERE processed_at < ? AND status IN ('done', 'processing', 'failed')`,
      )
      .bind(olderThanIso)
      .run();
  }

  async completeUpdate(updateId: number, token: string): Promise<void> {
    await this.db
      .prepare(
        `UPDATE processed_update SET status = 'done', processed_at = ?
         WHERE update_id = ? AND status = 'processing' AND claim_token = ?`,
      )
      .bind(nowIso(), updateId, token)
      .run();
  }

  async releaseUpdate(updateId: number, token: string): Promise<void> {
    await this.failUpdate(updateId, token);
  }

  async failUpdate(updateId: number, token: string): Promise<void> {
    await this.db
      .prepare(
        `UPDATE processed_update
         SET status = 'failed', processed_at = ?, claim_token = NULL
         WHERE update_id = ? AND status = 'processing' AND claim_token = ?`,
      )
      .bind(nowIso(), updateId, token)
      .run();
  }

  async touchLastMessageTime(userId: number, timestamp: number | null): Promise<void> {
    await this.getRuntime(userId);
    await this.db
      .prepare(`UPDATE user_runtime SET last_message_time = ? WHERE user_id = ?`)
      .bind(timestamp, userId)
      .run();
  }

  async restoreLastMessageTime(
    userId: number,
    writtenTimestamp: number,
    previousTimestamp: number | null,
  ): Promise<void> {
    await this.db
      .prepare(
        `UPDATE user_runtime SET last_message_time = ?
         WHERE user_id = ? AND last_message_time = ?`,
      )
      .bind(previousTimestamp, userId, writtenTimestamp)
      .run();
  }

  async enqueueBroadcast(fromChatId: number, messageId: number): Promise<number> {
    const result = await this.db
      .prepare(
        `INSERT INTO broadcast_job (from_chat_id, message_id, created_at, status)
         VALUES (?, ?, ?, 'pending')`,
      )
      .bind(fromChatId, messageId, nowIso())
      .run();
    return Number(result.meta.last_row_id);
  }

  async getPendingBroadcast(): Promise<BroadcastJobRow | null> {
    return this.db
      .prepare(`SELECT * FROM broadcast_job WHERE status IN ('pending', 'running') ORDER BY id ASC LIMIT 1`)
      .first<BroadcastJobRow>();
  }

  async updateBroadcast(job: BroadcastJobRow): Promise<void> {
    await this.db
      .prepare(
        `UPDATE broadcast_job
         SET cursor_user_id = ?, success_count = ?, failed_count = ?, status = ?
         WHERE id = ?`,
      )
      .bind(job.cursor_user_id, job.success_count, job.failed_count, job.status, job.id)
      .run();
  }

  async nextBroadcastUsers(afterUserId: number, limit: number): Promise<UserRow[]> {
    const result = await this.db
      .prepare(`SELECT * FROM "user" WHERE user_id > ? ORDER BY user_id ASC LIMIT ?`)
      .bind(afterUserId, limit)
      .all<UserRow>();
    return result.results ?? [];
  }

  async upsertPendingMediaGroup(row: PendingMediaGroupRow): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT OR IGNORE INTO pending_media_group
           (name, from_chat_id, target_id, media_group_id, direction, due_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(row.name, row.from_chat_id, row.target_id, row.media_group_id, row.direction, row.due_at)
      .run();
    return (result.meta.changes ?? 0) > 0;
  }

  async deletePendingMediaGroup(name: string): Promise<void> {
    await this.db.prepare(`DELETE FROM pending_media_group WHERE name = ?`).bind(name).run();
  }

  async dueMediaGroups(nowMs: number, limit = 10): Promise<PendingMediaGroupRow[]> {
    const result = await this.db
      .prepare(
        `SELECT * FROM pending_media_group
         WHERE due_at <= ?
         ORDER BY attempts ASC, due_at ASC
         LIMIT ?`,
      )
      .bind(nowMs, limit)
      .all<PendingMediaGroupRow>();
    return result.results ?? [];
  }

  async bumpMediaGroupAttempt(name: string, dueAt: number): Promise<void> {
    await this.db
      .prepare(
        `UPDATE pending_media_group
         SET attempts = attempts + 1, due_at = ?
         WHERE name = ?`,
      )
      .bind(dueAt, name)
      .run();
  }
}
