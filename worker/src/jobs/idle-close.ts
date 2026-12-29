import type { AppContext } from "../app";
import { TelegramError } from "../telegram/client";

/** Two Telegram calls per topic; stay under the free-plan subrequest cap. */
export const IDLE_CLOSE_BATCH_SIZE = 10;
export const IDLE_CLOSE_FAILURE_CAP = 3;

export async function closeIdleTopics(ctx: AppContext): Promise<void> {
  if (ctx.config.idleCloseHours <= 0) {
    return;
  }
  const idleBefore = new Date(Date.now() - ctx.config.idleCloseHours * 3600 * 1000).toISOString();
  const cursor = Number.parseInt((await ctx.repo.getMaintenanceFlag("idle_close_cursor")) ?? "0", 10) || 0;
  let idleTopics = await ctx.repo.getIdleOpenTopics(idleBefore, IDLE_CLOSE_BATCH_SIZE, cursor);
  let activeCursor = cursor;
  if (idleTopics.length === 0 && cursor > 0) {
    activeCursor = 0;
    idleTopics = await ctx.repo.getIdleOpenTopics(idleBefore, IDLE_CLOSE_BATCH_SIZE, 0);
  }

  let closed = 0;
  let transientFailures = 0;
  for (const item of idleTopics) {
    try {
      await ctx.telegram.closeForumTopic(ctx.config.adminGroupId, item.message_thread_id);
    } catch (error) {
      if (isMissingTopic(error)) {
        await ctx.repo.setThreadStatus(item.message_thread_id, "closed");
        activeCursor = item.user_id;
        continue;
      }
      transientFailures += 1;
      ctx.logger.warning("Failed to auto-close idle topic", {
        threadId: item.message_thread_id,
        error: error instanceof Error ? error.message : String(error),
      });
      activeCursor = item.user_id;
      if (transientFailures >= IDLE_CLOSE_FAILURE_CAP) {
        break;
      }
      continue;
    }
    await ctx.repo.setThreadStatus(item.message_thread_id, "closed");
    try {
      await ctx.telegram.sendMessage(
        item.user_id,
        `由于超过 ${ctx.config.idleCloseHours} 小时没有新消息，本次会话已自动关闭。如需继续联系，请重新发送消息。`,
      );
    } catch (error) {
      ctx.logger.info("Failed to notify user about idle close", {
        userId: item.user_id,
        error: error instanceof TelegramError ? error.message : String(error),
      });
    }
    closed += 1;
    activeCursor = item.user_id;
  }
  if (closed > 0) {
    ctx.logger.info("Auto-closed idle topics", { count: closed });
  }

  await ctx.repo.setMaintenanceFlag("idle_close_cursor", String(activeCursor));
  if (transientFailures >= IDLE_CLOSE_FAILURE_CAP) {
    await ctx.repo.setMaintenanceFlag("idle_close_continue", "0");
    return;
  }
  const remaining = await ctx.repo.getIdleOpenTopics(idleBefore, 1, activeCursor);
  await ctx.repo.setMaintenanceFlag("idle_close_continue", remaining.length > 0 ? "1" : "0");
  if (remaining.length === 0) {
    await ctx.repo.setMaintenanceFlag("idle_close_cursor", "0");
  }
}

function isMissingTopic(error: unknown): boolean {
  if (!(error instanceof TelegramError) || !error.isBadRequest) {
    return false;
  }
  const message = error.message.toLowerCase();
  return message.includes("not found") || message.includes("topic_deleted") || message.includes("topic_id_invalid");
}

export async function flushDueMediaGroups(ctx: AppContext): Promise<void> {
  const due = await ctx.repo.dueMediaGroups(Date.now(), 8);
  for (const row of due) {
    const stub = ctx.env.MEDIA_GROUP.getByName(row.name);
    await stub.schedule({
      name: row.name,
      fromChatId: row.from_chat_id,
      targetId: row.target_id,
      mediaGroupId: row.media_group_id,
      direction: row.direction,
      delayMs: 0,
    });
  }
}
