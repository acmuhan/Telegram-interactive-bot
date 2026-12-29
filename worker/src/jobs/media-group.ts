import type { AppContext } from "../app";
import { TelegramError } from "../telegram/client";

export function mediaGroupJobName(
  direction: string,
  fromChatId: number,
  targetId: number,
  mediaGroupId: string,
): string {
  return `sendmediagroup_${direction}_${fromChatId}_${targetId}_${mediaGroupId}`;
}

export async function scheduleMediaGroup(
  ctx: AppContext,
  fromChatId: number,
  targetId: number,
  mediaGroupId: string,
  direction: "u2a" | "a2u",
): Promise<void> {
  const name = mediaGroupJobName(direction, fromChatId, targetId, mediaGroupId);
  const dueAt = Date.now() + ctx.config.mediaGroupDelay * 1000;
  const inserted = await ctx.repo.upsertPendingMediaGroup({
    name,
    from_chat_id: fromChatId,
    target_id: targetId,
    media_group_id: mediaGroupId,
    direction,
    due_at: dueAt,
  });
  if (!inserted) {
    return;
  }
  const stub = ctx.env.MEDIA_GROUP.getByName(name);
  await stub.schedule({
    name,
    fromChatId,
    targetId,
    mediaGroupId,
    direction,
    delayMs: ctx.config.mediaGroupDelay * 1000,
  });
}

export async function relayMediaGroup(
  ctx: AppContext,
  fromChatId: number,
  targetId: number,
  mediaGroupId: string,
  direction: string,
): Promise<void> {
  const mediaMessages = await ctx.repo.getMediaGroupMessages(fromChatId, mediaGroupId);
  if (mediaMessages.length === 0) {
    return;
  }
  try {
    if (direction === "u2a") {
      const dbUser = await ctx.repo.getUserById(fromChatId);
      if (!dbUser?.message_thread_id) {
        return;
      }
      const copied = await ctx.telegram.copyMessages({
        chat_id: targetId,
        from_chat_id: fromChatId,
        message_ids: mediaMessages.map((item) => item.message_id),
        message_thread_id: dbUser.message_thread_id,
      });
      for (let i = 0; i < copied.length; i += 1) {
        const sent = copied[i];
        const original = mediaMessages[i];
        if (sent && original) {
          await ctx.repo.saveMessageMap(fromChatId, original.message_id, sent.message_id);
        }
      }
    } else {
      const copied = await ctx.telegram.copyMessages({
        chat_id: targetId,
        from_chat_id: fromChatId,
        message_ids: mediaMessages.map((item) => item.message_id),
      });
      for (let i = 0; i < copied.length; i += 1) {
        const sent = copied[i];
        const original = mediaMessages[i];
        if (sent && original) {
          await ctx.repo.saveMessageMap(targetId, sent.message_id, original.message_id);
        }
      }
    }
  } catch (error) {
    ctx.logger.error("Failed to send media group", {
      mediaGroupId,
      error: error instanceof Error ? error.message : String(error),
    });
    if (!(error instanceof TelegramError)) {
      throw error;
    }
  }
}
