import type { AppContext } from "../app";
import { isAdmin } from "../config";
import { escapeHtml } from "../html";
import { TelegramError } from "../telegram/client";

export async function applyBan(
  ctx: AppContext,
  adminId: number,
  targetUserId: number,
  reason: string,
): Promise<string> {
  if (isAdmin(ctx.config, targetUserId)) {
    return "无法封禁管理员账号。";
  }
  const target = await ctx.repo.setUserBan(targetUserId, true, adminId, reason);
  if (!target) {
    return `未找到用户 <code>${targetUserId}</code>。请确认该用户已经与机器人产生过会话记录。`;
  }
  if (target.message_thread_id) {
    await ctx.repo.setThreadStatus(target.message_thread_id, "closed");
  }
  try {
    await ctx.telegram.sendMessage(targetUserId, "当前账号已被限制使用本服务。");
  } catch (error) {
    ctx.logger.info("Failed to notify banned user", {
      userId: targetUserId,
      error: error instanceof TelegramError ? error.message : String(error),
    });
  }
  return `已封禁用户 <code>${targetUserId}</code>。\n备注：${escapeHtml(reason)}`;
}

export async function applyUnban(ctx: AppContext, adminId: number, targetUserId: number): Promise<string> {
  const target = await ctx.repo.setUserBan(targetUserId, false, adminId, null);
  if (!target) {
    return `未找到用户 <code>${targetUserId}</code>。请确认该用户已经与机器人产生过会话记录。`;
  }
  if (target.message_thread_id) {
    try {
      await ctx.telegram.reopenForumTopic(ctx.config.adminGroupId, target.message_thread_id);
      await ctx.repo.setThreadStatus(target.message_thread_id, "opened");
    } catch (error) {
      const description = error instanceof Error ? error.message.toLowerCase() : "";
      if (description.includes("not closed") || description.includes("topic_not_modified")) {
        await ctx.repo.setThreadStatus(target.message_thread_id, "opened");
      } else {
        ctx.logger.warning("Failed to reopen topic after unban", {
          threadId: target.message_thread_id,
          error: error instanceof Error ? error.message : String(error),
        });
        return `已解除封禁用户 <code>${targetUserId}</code>，但重新打开话题失败，请手动重开会话。`;
      }
    }
  }
  try {
    await ctx.telegram.sendMessage(targetUserId, "封禁已解除，您可以继续使用本服务。");
  } catch (error) {
    ctx.logger.info("Failed to notify unbanned user", {
      userId: targetUserId,
      error: error instanceof TelegramError ? error.message : String(error),
    });
  }
  return `已解除封禁用户 <code>${targetUserId}</code>。`;
}

export async function applyClose(ctx: AppContext, targetUserId: number): Promise<string> {
  const target = await ctx.repo.getUserById(targetUserId);
  if (!target?.message_thread_id) {
    return `用户 <code>${targetUserId}</code> 当前没有进行中的会话。`;
  }
  if ((await ctx.repo.getThreadStatus(target.message_thread_id)) === "closed") {
    return "该会话已处于关闭状态。";
  }
  // Persist closed first so the forum_topic_closed service message does not
  // send a second end notice. Roll back if Telegram rejects the close.
  await ctx.repo.setThreadStatus(target.message_thread_id, "closed");
  try {
    await ctx.telegram.closeForumTopic(ctx.config.adminGroupId, target.message_thread_id);
  } catch (error) {
    await ctx.repo.setThreadStatus(target.message_thread_id, "opened");
    ctx.logger.warning("Failed to close topic", {
      threadId: target.message_thread_id,
      error: error instanceof Error ? error.message : String(error),
    });
    return `关闭用户 <code>${targetUserId}</code> 的会话失败，请稍后重试。`;
  }
  try {
    await ctx.telegram.sendMessage(
      targetUserId,
      "会话已结束。管理员已关闭当前会话，后续留言将不会被转发。",
    );
  } catch (error) {
    ctx.logger.info("Failed to notify user about close", {
      userId: targetUserId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return `已关闭用户 <code>${targetUserId}</code> 的会话。`;
}

export async function applyReopen(ctx: AppContext, targetUserId: number): Promise<string> {
  const target = await ctx.repo.getUserById(targetUserId);
  if (!target?.message_thread_id) {
    return `用户 <code>${targetUserId}</code> 当前没有会话话题。`;
  }
  if ((await ctx.repo.getThreadStatus(target.message_thread_id)) === "opened") {
    return "该会话已处于开启状态。";
  }
  try {
    await ctx.telegram.reopenForumTopic(ctx.config.adminGroupId, target.message_thread_id);
  } catch (error) {
    ctx.logger.warning("Failed to reopen topic", {
      threadId: target.message_thread_id,
      error: error instanceof Error ? error.message : String(error),
    });
    return `重新开启用户 <code>${targetUserId}</code> 的会话失败，请稍后重试。`;
  }
  await ctx.repo.setThreadStatus(target.message_thread_id, "opened");
  try {
    await ctx.telegram.sendMessage(targetUserId, "会话已重新开启，您可以继续发送消息。");
  } catch (error) {
    ctx.logger.info("Failed to notify user about reopen", {
      userId: targetUserId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return `已重新开启用户 <code>${targetUserId}</code> 的会话。`;
}
