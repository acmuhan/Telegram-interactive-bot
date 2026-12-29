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
  const stub = ctx.env.MEDIA_GROUP.getByName(name);
  if (!inserted) {
    await stub.noteLatePart();
    return;
  }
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
): Promise<"done" | "more"> {
  const mediaMessages = await ctx.repo.getMediaGroupMessages(fromChatId, mediaGroupId);
  if (mediaMessages.length === 0) {
    return "done";
  }
  try {
    if (direction === "u2a") {
      const dbUser = await ctx.repo.getUserById(fromChatId);
      if (!dbUser?.message_thread_id) {
        return "done";
      }
      const copied = await ctx.telegram.copyMessages({
        chat_id: targetId,
        from_chat_id: fromChatId,
        message_ids: mediaMessages.map((item) => item.message_id),
        message_thread_id: dbUser.message_thread_id,
      });
      await mapCopiedAlbum(ctx, fromChatId, mediaMessages, copied, "u2a");
    } else {
      const copied = await ctx.telegram.copyMessages({
        chat_id: targetId,
        from_chat_id: fromChatId,
        message_ids: mediaMessages.map((item) => item.message_id),
      });
      await mapCopiedAlbum(ctx, targetId, mediaMessages, copied, "a2u");
    }
    await ctx.repo.markMediaGroupDelivered(
      fromChatId,
      mediaMessages.map((item) => item.message_id),
    );
  } catch (error) {
    ctx.logger.error("Failed to send media group", {
      mediaGroupId,
      error: error instanceof Error ? error.message : String(error),
    });
    if (error instanceof TelegramError && error.isBadRequest && direction === "u2a") {
      await recoverDeletedTopic(ctx, fromChatId);
      return "done";
    }
    throw error;
  }

  const remaining = await ctx.repo.countUndeliveredMediaGroup(fromChatId, mediaGroupId);
  return remaining > 0 ? "more" : "done";
}

async function mapCopiedAlbum(
  ctx: AppContext,
  userId: number,
  originals: Array<{ message_id: number }>,
  copied: Array<{ message_id: number }>,
  direction: "u2a" | "a2u",
): Promise<void> {
  if (copied.length !== originals.length) {
    ctx.logger.warning("Skipping ambiguous album message maps", {
      expected: originals.length,
      copied: copied.length,
    });
    return;
  }
  for (let i = 0; i < copied.length; i += 1) {
    const sent = copied[i];
    const original = originals[i];
    if (!sent || !original) {
      continue;
    }
    if (direction === "u2a") {
      await ctx.repo.saveMessageMap(userId, original.message_id, sent.message_id);
    } else {
      await ctx.repo.saveMessageMap(userId, sent.message_id, original.message_id);
    }
  }
}

async function recoverDeletedTopic(ctx: AppContext, userId: number): Promise<void> {
  if (ctx.config.deleteTopicAsForeverBan) {
    await ctx.telegram.sendMessage(userId, "发送失败：当前会话话题已被删除，请联系管理员重新开启会话。");
    return;
  }
  await ctx.repo.resetUserTopic(userId);
  await ctx.telegram.sendMessage(userId, "发送失败：当前会话话题已被删除。请重新发送消息以创建新的会话。");
}
