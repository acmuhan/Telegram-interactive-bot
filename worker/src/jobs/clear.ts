import type { AppContext } from "../app";
import { chunked } from "../commands";

/** Keep /clear deletes under the free-plan external subrequest cap. */
export const CLEAR_DELETE_CHUNKS_PER_RUN = 15;

export async function continueClearJobs(ctx: AppContext): Promise<void> {
  const job = await ctx.repo.getPendingClearJob();
  if (!job) {
    return;
  }
  await processClearJob(ctx, job.user_id, job.next_offset);
}

export async function processClearJob(ctx: AppContext, userId: number, offset: number): Promise<boolean> {
  const messageIds = await ctx.repo.getUserMessageIds(userId, offset, CLEAR_DELETE_CHUNKS_PER_RUN * 100);
  if (messageIds.length === 0) {
    await ctx.repo.updateClearJob(userId, offset, "done");
    return false;
  }

  let processed = 0;
  for (const chunk of chunked(messageIds)) {
    try {
      await ctx.telegram.deleteMessages(userId, chunk);
    } catch (error) {
      ctx.logger.warning("Failed to delete a chunk of user messages", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    processed += chunk.length;
  }

  const nextOffset = offset + processed;
  const remaining = await ctx.repo.getUserMessageIds(userId, nextOffset, 1);
  if (remaining.length === 0) {
    await ctx.repo.updateClearJob(userId, nextOffset, "done");
    return false;
  }
  await ctx.repo.updateClearJob(userId, nextOffset, "pending");
  return true;
}
