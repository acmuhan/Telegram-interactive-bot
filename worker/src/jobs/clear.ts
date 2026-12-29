import type { AppContext } from "../app";
import { chunked } from "../commands";

/** Keep /clear deletes under the free-plan external subrequest cap. */
export const CLEAR_DELETE_CHUNKS_PER_RUN = 5;
const CLEAR_LEASE_MS = 55_000;

export async function continueClearJobs(ctx: AppContext): Promise<void> {
  const job = await ctx.repo.getPendingClearJob();
  if (!job) {
    return;
  }
  await processClearJob(ctx, job.user_id, job.next_offset, job.max_message_id);
}

export async function processClearJob(
  ctx: AppContext,
  userId: number,
  offset: number,
  maxMessageId: number,
): Promise<boolean> {
  if (!(await ctx.repo.claimClearJob(userId, CLEAR_LEASE_MS))) {
    return false;
  }

  const messageIds = await ctx.repo.getUserMessageIds(
    userId,
    offset,
    CLEAR_DELETE_CHUNKS_PER_RUN * 100,
    maxMessageId,
  );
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
    await ctx.repo.updateClearJob(userId, offset + processed, "pending");
  }

  const nextOffset = offset + processed;
  const remaining = await ctx.repo.getUserMessageIds(userId, nextOffset, 1, maxMessageId);
  if (remaining.length === 0) {
    await ctx.repo.updateClearJob(userId, nextOffset, "done");
    return false;
  }
  await ctx.repo.releaseClearLease(userId);
  return true;
}
