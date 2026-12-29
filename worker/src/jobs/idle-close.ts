import type { AppContext } from "../app";
import { TelegramError } from "../telegram/client";

/** Two Telegram calls per topic; stay under the free-plan subrequest cap. */
export const IDLE_CLOSE_BATCH_SIZE = 5;
export const IDLE_CLOSE_FAILURE_CAP = 3;
/** Leave headroom under the free-plan 50-subrequest cap for D1, DO, and retries. */
export const IDLE_CLOSE_SUBREQUEST_BUDGET = 40;
const TELEGRAM_CALL_COST = 1;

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
  let consecutiveFailures = 0;
  let used = 4;
  let stoppedEarly = false;
  try {
    for (const item of idleTopics) {
      if (used + TELEGRAM_CALL_COST * 2 + 2 > IDLE_CLOSE_SUBREQUEST_BUDGET) {
        stoppedEarly = true;
        break;
      }
      try {
        used += TELEGRAM_CALL_COST;
        await ctx.telegram.closeForumTopic(ctx.config.adminGroupId, item.message_thread_id);
      } catch (error) {
        if (error instanceof TelegramError && error.errorCode === 429) {
          await ctx.repo.setMaintenanceFlag("idle_close_cursor", String(activeCursor));
          await ctx.repo.setMaintenanceFlag("idle_close_continue", "1");
          throw error;
        }
        if (isMissingTopic(error)) {
          used += 1;
          await ctx.repo.setThreadStatus(item.message_thread_id, "closed");
          activeCursor = item.user_id;
          consecutiveFailures = 0;
          continue;
        }
        consecutiveFailures += 1;
        ctx.logger.warning("Failed to auto-close idle topic", {
          threadId: item.message_thread_id,
          error: error instanceof Error ? error.message : String(error),
        });
        activeCursor = item.user_id;
        if (consecutiveFailures >= IDLE_CLOSE_FAILURE_CAP) {
          stoppedEarly = true;
          break;
        }
        continue;
      }
      used += 1;
      await ctx.repo.setThreadStatus(item.message_thread_id, "closed");
      try {
        used += TELEGRAM_CALL_COST;
        await ctx.telegram.sendMessage(
          item.user_id,
          `由于超过 ${ctx.config.idleCloseHours} 小时没有新消息，本次会话已自动关闭。如需继续联系，请重新发送消息。`,
        );
      } catch (error) {
        ctx.logger.info("Failed to notify user about idle close", {
          userId: item.user_id,
          error: error instanceof TelegramError ? error.message : String(error),
        });
        if (error instanceof TelegramError && error.errorCode === 429) {
          closed += 1;
          consecutiveFailures = 0;
          activeCursor = item.user_id;
          await ctx.repo.setMaintenanceFlag("idle_close_cursor", String(activeCursor));
          await ctx.repo.setMaintenanceFlag("idle_close_continue", "1");
          throw error;
        }
      }
      closed += 1;
      consecutiveFailures = 0;
      activeCursor = item.user_id;
      used += 1;
      await ctx.repo.setMaintenanceFlag("idle_close_cursor", String(activeCursor));
    }
  } finally {
    await ctx.repo.setMaintenanceFlag("idle_close_cursor", String(activeCursor));
  }
  if (closed > 0) {
    ctx.logger.info("Auto-closed idle topics", { count: closed });
  }
  if (consecutiveFailures >= IDLE_CLOSE_FAILURE_CAP) {
    await ctx.repo.setMaintenanceFlag("idle_close_continue", "0");
    return;
  }
  const remaining = await ctx.repo.getIdleOpenTopics(idleBefore, 1, activeCursor);
  await ctx.repo.setMaintenanceFlag(
    "idle_close_continue",
    remaining.length > 0 || stoppedEarly ? "1" : "0",
  );
  if (remaining.length === 0 && !stoppedEarly) {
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
    try {
      const stub = ctx.env.MEDIA_GROUP.getByName(row.name);
      await stub.schedule({
        name: row.name,
        fromChatId: row.from_chat_id,
        targetId: row.target_id,
        mediaGroupId: row.media_group_id,
        direction: row.direction,
        delayMs: 0,
      });
      await ctx.repo.bumpMediaGroupAttempt(row.name, Date.now());
    } catch (error) {
      ctx.logger.warning("Failed to flush pending media group", {
        name: row.name,
        error: error instanceof Error ? error.message : String(error),
      });
      await ctx.repo.bumpMediaGroupAttempt(row.name, Date.now() + 60_000);
    }
  }
}
