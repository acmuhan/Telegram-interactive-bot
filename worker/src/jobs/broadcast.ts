import type { AppContext } from "../app";
import { isBanned } from "../db/types";
import { TelegramError } from "../telegram/client";

/** Stay well under the free-plan 50 external subrequest cap, including D1 writes. */
export const BROADCAST_BATCH_SIZE = 12;
const BROADCAST_SUBREQUEST_BUDGET = 40;

export async function processBroadcastBatch(ctx: AppContext): Promise<boolean> {
  const job = await ctx.repo.getPendingBroadcast();
  if (!job) {
    return false;
  }
  job.status = "running";
  const users = await ctx.repo.nextBroadcastUsers(job.cursor_user_id, BROADCAST_BATCH_SIZE);
  if (users.length === 0) {
    job.status = "done";
    await ctx.repo.updateBroadcast(job);
    ctx.logger.info("Broadcast finished", {
      success: job.success_count,
      failed: job.failed_count,
    });
    return false;
  }

  let used = 3;
  for (const user of users) {
    if (used + 2 > BROADCAST_SUBREQUEST_BUDGET) {
      await ctx.repo.updateBroadcast(job);
      return true;
    }
    if (isBanned(user)) {
      job.failed_count += 1;
      job.cursor_user_id = user.user_id;
      used += 1;
      await ctx.repo.updateBroadcast(job);
      continue;
    }
    try {
      used += 1;
      await ctx.telegram.copyMessage({
        chat_id: user.user_id,
        from_chat_id: job.from_chat_id,
        message_id: job.message_id,
      });
      job.success_count += 1;
      job.cursor_user_id = user.user_id;
      used += 1;
      await ctx.repo.updateBroadcast(job);
    } catch (error) {
      if (error instanceof TelegramError && error.errorCode === 429) {
        await ctx.repo.updateBroadcast(job);
        throw error;
      }
      job.failed_count += 1;
      job.cursor_user_id = user.user_id;
      await ctx.repo.updateBroadcast(job);
      if (!(error instanceof TelegramError)) {
        ctx.logger.warning("Broadcast copy failed", {
          userId: user.user_id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  return true;
}
