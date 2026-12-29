import type { AppContext } from "../app";
import { TelegramError } from "../telegram/client";

/** Two Telegram calls per topic; stay under the free-plan subrequest cap. */
export const IDLE_CLOSE_BATCH_SIZE = 15;

export async function closeIdleTopics(ctx: AppContext): Promise<void> {
  if (ctx.config.idleCloseHours <= 0) {
    await ctx.repo.setMaintenanceFlag("idle_close_continue", "0");
    return;
  }
  const idleBefore = new Date(Date.now() - ctx.config.idleCloseHours * 3600 * 1000).toISOString();
  const idleTopics = await ctx.repo.getIdleOpenTopics(idleBefore, IDLE_CLOSE_BATCH_SIZE);
  let closed = 0;
  for (const item of idleTopics) {
    try {
      await ctx.telegram.closeForumTopic(ctx.config.adminGroupId, item.message_thread_id);
    } catch (error) {
      ctx.logger.warning("Failed to auto-close idle topic", {
        threadId: item.message_thread_id,
        error: error instanceof Error ? error.message : String(error),
      });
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
  }
  if (closed > 0) {
    ctx.logger.info("Auto-closed idle topics", { count: closed });
  }
  const remaining = await ctx.repo.getIdleOpenTopics(idleBefore, 1);
  await ctx.repo.setMaintenanceFlag("idle_close_continue", remaining.length > 0 ? "1" : "0");
}

export async function flushDueMediaGroups(ctx: AppContext): Promise<void> {
  const due = await ctx.repo.dueMediaGroups(Date.now());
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
