import type { AppContext } from "../app";
import { isBanned } from "../db/types";
import { escapeHtml } from "../html";
import { scheduleMediaGroup } from "../jobs/media-group";
import { TelegramError } from "../telegram/client";
import type { TelegramMessage, TelegramUser } from "../telegram/types";
import { captionHtml } from "../telegram/types";
import { checkHuman } from "./captcha";

export async function forwardUserToAdmin(
  ctx: AppContext,
  message: TelegramMessage,
  user: TelegramUser,
  options: { retryOfFailed?: boolean } = {},
): Promise<void> {
  const runtime = await ctx.repo.getRuntime(user.id);
  const now = Date.now() / 1000;
  const continuingAlbum = Boolean(
    message.media_group_id &&
      (await ctx.repo.countUndeliveredMediaGroup(message.chat.id, String(message.media_group_id))) > 0,
  );
  if (
    !options.retryOfFailed &&
    !continuingAlbum &&
    ctx.config.messageInterval &&
    (runtime.last_message_time ?? 0) > now - ctx.config.messageInterval
  ) {
    await ctx.telegram.sendMessage(message.chat.id, "消息发送过于频繁，请稍后再试。", {
      parse_mode: "HTML",
      reply_to_message_id: message.message_id,
    });
    return;
  }

  await ctx.repo.upsertUser(user);
  const dbUser = await ctx.repo.getUserById(user.id);
  if (dbUser && isBanned(dbUser)) {
    await ctx.telegram.sendMessage(message.chat.id, "当前账号已被限制使用本服务。", {
      parse_mode: "HTML",
      reply_to_message_id: message.message_id,
    });
    return;
  }
  if (!ctx.config.disableCaptcha && !(await checkHuman(ctx, message, user.id))) {
    return;
  }

  const previousMessageTime = runtime.last_message_time;
  await ctx.repo.touchLastMessageTime(user.id, now);
  await ctx.repo.touchUserActivity(user.id);

  try {
    await forwardVerifiedUserMessage(ctx, message, user);
  } catch (error) {
    await ctx.repo.restoreLastMessageTime(user.id, now, previousMessageTime);
    throw error;
  }
}

async function forwardVerifiedUserMessage(
  ctx: AppContext,
  message: TelegramMessage,
  user: TelegramUser,
): Promise<void> {
  const gate = ctx.env.USER_GATE.getByName(String(user.id));
  const threadId = await gate.ensureTopic(user);
  if ((await ctx.repo.getThreadStatus(threadId)) === "closed") {
    await ctx.telegram.sendMessage(
      message.chat.id,
      "当前会话已关闭。如需继续联系，请通过其他渠道联系管理员重新开启会话。",
      { parse_mode: "HTML", reply_to_message_id: message.message_id },
    );
    return;
  }

  if (message.media_group_id) {
    await ctx.repo.saveMediaGroupMessage(
      message.chat.id,
      message.message_id,
      String(message.media_group_id),
      captionHtml(message),
    );
    await scheduleMediaGroup(ctx, user.id, ctx.config.adminGroupId, String(message.media_group_id), "u2a");
    return;
  }

  const copyParams: {
    chat_id: number;
    from_chat_id: number;
    message_id: number;
    message_thread_id: number;
    reply_to_message_id?: number;
  } = {
    chat_id: ctx.config.adminGroupId,
    from_chat_id: message.chat.id,
    message_id: message.message_id,
    message_thread_id: threadId,
  };
  if (message.reply_to_message) {
    const replyId = await ctx.repo.findGroupReplyId(user.id, message.reply_to_message.message_id);
    if (replyId) {
      copyParams.reply_to_message_id = replyId;
    }
  }

  try {
    const copied = await ctx.telegram.copyMessage(copyParams);
    await ctx.repo.saveMessageMap(user.id, message.message_id, copied.message_id);
  } catch (error) {
    if (error instanceof TelegramError && error.isRetryable) {
      throw error;
    }
    if (error instanceof TelegramError && error.isBadRequest) {
      ctx.logger.warning("User to admin forwarding failed", { error: error.message });
      if (ctx.config.deleteTopicAsForeverBan) {
        await ctx.telegram.sendMessage(
          message.chat.id,
          "发送失败：当前会话话题已被删除，请联系管理员重新开启会话。",
          { parse_mode: "HTML", reply_to_message_id: message.message_id },
        );
      } else {
        await ctx.repo.resetUserTopic(user.id);
        await ctx.telegram.sendMessage(
          message.chat.id,
          "发送失败：当前会话话题已被删除。请重新发送消息以创建新的会话。",
          { parse_mode: "HTML", reply_to_message_id: message.message_id },
        );
      }
      return;
    }
    ctx.logger.error("User to admin forwarding failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    await ctx.telegram.sendMessage(
      message.chat.id,
      `发送失败：${escapeHtml(error instanceof Error ? error.message : String(error))}`,
      { parse_mode: "HTML", reply_to_message_id: message.message_id },
    );
  }
}

export async function forwardAdminToUser(
  ctx: AppContext,
  message: TelegramMessage,
  admin: TelegramUser,
): Promise<void> {
  await ctx.repo.upsertUser(admin);
  const threadId = message.message_thread_id;
  if (!threadId) {
    return;
  }
  const targetUser = await ctx.repo.getUserByThread(threadId);
  if (!targetUser) {
    ctx.logger.debug("No user mapped for thread", { threadId });
    return;
  }
  const userId = targetUser.user_id;

  if (message.forum_topic_created) {
    await ctx.repo.setThreadStatus(threadId, "opened");
    return;
  }
  if (message.forum_topic_closed) {
    const was = await ctx.repo.getThreadStatus(threadId);
    await ctx.repo.setThreadStatus(threadId, "closed");
    if (was !== "closed") {
      await ctx.telegram.sendMessage(userId, "会话已结束。管理员已关闭当前会话，后续留言将不会被转发。");
    }
    return;
  }
  if (message.forum_topic_reopened) {
    const was = await ctx.repo.getThreadStatus(threadId);
    await ctx.repo.setThreadStatus(threadId, "opened");
    if (was !== "opened") {
      await ctx.telegram.sendMessage(userId, "会话已重新开启，您可以继续发送消息。");
    }
    return;
  }
  if ((await ctx.repo.getThreadStatus(threadId)) === "closed") {
    await ctx.telegram.sendMessage(message.chat.id, "当前会话已关闭。请重新开启会话后再回复用户。", {
      parse_mode: "HTML",
      message_thread_id: threadId,
      reply_to_message_id: message.message_id,
    });
    return;
  }

  if (message.media_group_id) {
    await ctx.repo.saveMediaGroupMessage(
      message.chat.id,
      message.message_id,
      String(message.media_group_id),
      captionHtml(message),
    );
    await scheduleMediaGroup(ctx, message.chat.id, userId, String(message.media_group_id), "a2u");
    return;
  }

  const copyParams: {
    chat_id: number;
    from_chat_id: number;
    message_id: number;
    reply_to_message_id?: number;
  } = {
    chat_id: userId,
    from_chat_id: message.chat.id,
    message_id: message.message_id,
  };
  if (message.reply_to_message) {
    const replyId = await ctx.repo.findUserReplyId(message.reply_to_message.message_id);
    if (replyId) {
      copyParams.reply_to_message_id = replyId;
    }
  }
  try {
    const copied = await ctx.telegram.copyMessage(copyParams);
    await ctx.repo.saveMessageMap(userId, copied.message_id, message.message_id);
  } catch (error) {
    if (error instanceof TelegramError && error.isRetryable) {
      throw error;
    }
    ctx.logger.error("Admin to user forwarding failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    await ctx.telegram.sendMessage(
      message.chat.id,
      `发送失败：${escapeHtml(error instanceof Error ? error.message : String(error))}`,
      { parse_mode: "HTML", message_thread_id: threadId, reply_to_message_id: message.message_id },
    );
  }
}
