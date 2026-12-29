import type { AppContext } from "../app";
import { isAdmin } from "../config";
import { chunked, parsePositiveInt } from "../commands";
import { escapeHtml, mentionHtml } from "../html";
import { adminPanelMarkup, banListMarkup, userOpsMarkup, userStartMarkup } from "../markup";
import { TelegramError } from "../telegram/client";
import type { TelegramMessage, TelegramUser } from "../telegram/types";
import { userFullName } from "../telegram/types";
import {
  adminHelpText,
  BAN_PAGE_SIZE,
  buildBanListText,
  buildStatsText,
  buildStatusText,
  buildUserProfileText,
} from "../texts";
import { applyBan, applyClose, applyReopen, applyUnban } from "./sessions";

async function replyHtml(
  ctx: AppContext,
  message: TelegramMessage,
  text: string,
  markup?: ReturnType<typeof adminPanelMarkup>,
): Promise<void> {
  await ctx.telegram.sendMessage(message.chat.id, text, {
    parse_mode: "HTML",
    reply_to_message_id: message.message_id,
    message_thread_id: message.message_thread_id,
    reply_markup: markup,
  });
}

async function requireAdmin(ctx: AppContext, message: TelegramMessage, user: TelegramUser): Promise<boolean> {
  if (isAdmin(ctx.config, user.id)) {
    return true;
  }
  await replyHtml(ctx, message, "您没有权限执行此操作。");
  return false;
}

async function targetFromTopicOrArg(
  ctx: AppContext,
  message: TelegramMessage,
  args: string[],
): Promise<number | null> {
  const explicit = parsePositiveInt(args[0]);
  if (explicit !== null) {
    return explicit;
  }
  if (message.message_thread_id) {
    const topicUser = await ctx.repo.getUserByThread(message.message_thread_id);
    if (topicUser) {
      return topicUser.user_id;
    }
  }
  return null;
}

export async function handleStart(ctx: AppContext, message: TelegramMessage, user: TelegramUser): Promise<void> {
  await ctx.repo.upsertUser(user);
  if (isAdmin(ctx.config, user.id)) {
    try {
      const adminGroup = await ctx.telegram.getChat(ctx.config.adminGroupId);
      if (adminGroup.type !== "supergroup" && adminGroup.type !== "group") {
        throw new Error("ADMIN_GROUP_ID 不是群组");
      }
      await ctx.telegram.sendMessage(
        message.chat.id,
        `管理员您好，${mentionHtml(user.id, user.first_name)}（<code>${user.id}</code>）。\n\n` +
          `<b>${escapeHtml(ctx.config.appName)}</b> 已连接后台群：<b>${escapeHtml(adminGroup.title || "")}</b>。\n` +
          "您可以通过下方按钮查看状态或打开管理指令说明。",
        { parse_mode: "HTML", reply_markup: adminPanelMarkup() },
      );
    } catch (error) {
      if (error instanceof TelegramError && error.isBadRequest) {
        ctx.logger.error("Admin group check failed: chat not found", {
          adminGroupId: ctx.config.adminGroupId,
        });
        await ctx.telegram.sendMessage(
          message.chat.id,
          "⚠️ 后台管理群组设置错误：Telegram 返回 <code>Chat not found</code>。\n\n" +
            `当前 ADMIN_GROUP_ID：<code>${ctx.config.adminGroupId}</code>\n\n` +
            "请检查：\n" +
            "1. 机器人是否已经加入后台群；\n" +
            "2. 后台群 ID 是否完整，超级群通常以 <code>-100</code> 开头；\n" +
            "3. 如果刚把普通群升级为话题群/超级群，请重新获取群 ID；\n" +
            "4. 机器人是否拥有消息管理和话题管理权限。",
          { parse_mode: "HTML" },
        );
        return;
      }
      ctx.logger.error("Admin group check failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      await ctx.telegram.sendMessage(
        message.chat.id,
        "⚠️ 后台管理群组设置错误，请检查机器人是否已入群并拥有消息/话题管理权限。\n" +
          `错误细节：${escapeHtml(error instanceof Error ? error.message : String(error))}`,
        { parse_mode: "HTML" },
      );
    }
    return;
  }

  await ctx.telegram.sendMessage(
    message.chat.id,
    `${mentionHtml(user.id, userFullName(user))}，您好。\n\n${escapeHtml(ctx.config.welcomeMessage)}\n\n` +
      "发送正式消息前，请先完成安全验证。",
    { parse_mode: "HTML", reply_markup: userStartMarkup(user.id) },
  );
}

export async function collectStatus(ctx: AppContext) {
  let dbOk = true;
  let dbError = "";
  let totalUsers = 0;
  let bannedUsers = 0;
  let openTopics = 0;
  let closedTopics = 0;
  let deletedTopics = 0;
  let messageMaps = 0;
  try {
    totalUsers = await ctx.repo.countAllUsers();
    bannedUsers = await ctx.repo.countBannedUsers();
    openTopics = await ctx.repo.countTopicsByStatus("opened");
    closedTopics = await ctx.repo.countTopicsByStatus("closed");
    deletedTopics = await ctx.repo.countTopicsByStatus("deleted");
    messageMaps = await ctx.repo.countMessageMaps();
  } catch (error) {
    dbOk = false;
    dbError = error instanceof Error ? error.message : String(error);
    ctx.logger.error("Status database check failed", { error: dbError });
  }

  let groupTitle = String(ctx.config.adminGroupId);
  let groupOk = true;
  try {
    const adminGroup = await ctx.telegram.getChat(ctx.config.adminGroupId);
    groupTitle = adminGroup.title || String(ctx.config.adminGroupId);
  } catch (error) {
    groupOk = false;
    dbError = dbError || (error instanceof Error ? error.message : String(error));
  }

  return buildStatusText(ctx.config, {
    groupTitle,
    groupOk,
    dbOk,
    dbError,
    totalUsers,
    bannedUsers,
    openTopics,
    closedTopics,
    deletedTopics,
    messageMaps,
  });
}

export async function collectStats(ctx: AppContext): Promise<string> {
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  return buildStatsText(ctx.config.appName, {
    totalUsers: await ctx.repo.countAllUsers(),
    todayUsers: await ctx.repo.countUsersSince(dayStart),
    todayMessages: await ctx.repo.countMessagesSince(dayStart),
    openTopics: await ctx.repo.countTopicsByStatus("opened"),
    banned: await ctx.repo.countBannedUsers(),
    totalMessages: await ctx.repo.countMessageMaps(),
  });
}

export async function handleAdminCommand(
  ctx: AppContext,
  message: TelegramMessage,
  user: TelegramUser,
  name: string,
  args: string[],
): Promise<void> {
  if (!(await requireAdmin(ctx, message, user))) {
    return;
  }

  switch (name) {
    case "status":
      await replyHtml(ctx, message, await collectStatus(ctx), adminPanelMarkup());
      return;
    case "stats":
      await replyHtml(ctx, message, await collectStats(ctx), adminPanelMarkup());
      return;
    case "help":
      await replyHtml(ctx, message, adminHelpText(), adminPanelMarkup());
      return;
    case "info":
    case "panel": {
      const targetId = await targetFromTopicOrArg(ctx, message, args);
      if (!targetId) {
        await replyHtml(
          ctx,
          message,
          name === "info"
            ? "请在用户会话话题内使用 /info，或使用 <code>/info 用户ID</code>。"
            : "请在用户会话话题内使用 /panel，或使用 <code>/panel 用户ID</code>。",
        );
        return;
      }
      const target = await ctx.repo.getUserById(targetId);
      if (!target) {
        await replyHtml(
          ctx,
          message,
          `未找到用户 <code>${targetId}</code>。请确认该用户已经与机器人产生过会话记录。`,
        );
        return;
      }
      const count = await ctx.repo.countUserMessages(target.user_id);
      await replyHtml(ctx, message, buildUserProfileText(target, count), userOpsMarkup(target));
      return;
    }
    case "find": {
      if (!args[0]) {
        await replyHtml(ctx, message, "用法：<code>/find 用户ID</code> 或 <code>/find @用户名</code>。");
        return;
      }
      const query = args[0];
      const target = /^\d+$/.test(query)
        ? await ctx.repo.getUserById(Number.parseInt(query, 10))
        : await ctx.repo.getUserByUsername(query);
      if (!target) {
        await replyHtml(
          ctx,
          message,
          `未找到用户 <code>${escapeHtml(query)}</code>。请确认该用户已经与机器人产生过会话记录。`,
        );
        return;
      }
      const count = await ctx.repo.countUserMessages(target.user_id);
      await replyHtml(ctx, message, buildUserProfileText(target, count), userOpsMarkup(target));
      return;
    }
    case "note": {
      let targetId: number | null = null;
      let noteParts = args;
      const explicit = parsePositiveInt(args[0]);
      if (explicit !== null) {
        targetId = explicit;
        noteParts = args.slice(1);
      } else if (message.message_thread_id) {
        const topicUser = await ctx.repo.getUserByThread(message.message_thread_id);
        targetId = topicUser?.user_id ?? null;
      }
      if (!targetId) {
        await replyHtml(ctx, message, "请在用户会话话题内使用 /note，或使用 <code>/note 用户ID 备注内容</code>。");
        return;
      }
      const noteText = noteParts.join(" ").trim();
      const cleared = noteText.toLowerCase() === "clear" || noteText === "清空";
      const target = await ctx.repo.setUserNote(targetId, cleared ? null : noteText || null);
      if (!target) {
        await replyHtml(
          ctx,
          message,
          `未找到用户 <code>${targetId}</code>。请确认该用户已经与机器人产生过会话记录。`,
        );
        return;
      }
      if (cleared || !noteText) {
        await replyHtml(ctx, message, `已清空用户 <code>${targetId}</code> 的内部备注。`);
      } else {
        await replyHtml(ctx, message, `已记录用户 <code>${targetId}</code> 的内部备注：\n${escapeHtml(noteText)}`);
      }
      return;
    }
    case "ban": {
      if (args[0]?.toLowerCase() === "list") {
        let limit = 20;
        if (args[1]) {
          const parsed = Number.parseInt(args[1], 10);
          if (!Number.isFinite(parsed)) {
            await replyHtml(ctx, message, "用法：<code>/ban list [数量]</code>，数量必须是 1-50。");
            return;
          }
          limit = Math.max(1, Math.min(parsed, 50));
        }
        const banned = await ctx.repo.getBannedUsers(0, limit);
        const total = await ctx.repo.countBannedUsers();
        await replyHtml(ctx, message, buildBanListText(banned, 0, total), adminPanelMarkup());
        return;
      }
      let targetId: number | null = null;
      let reasonParts = args;
      const explicit = parsePositiveInt(args[0]);
      if (explicit !== null) {
        targetId = explicit;
        reasonParts = args.slice(1);
      } else if (message.message_thread_id) {
        const topicUser = await ctx.repo.getUserByThread(message.message_thread_id);
        targetId = topicUser?.user_id ?? null;
      }
      if (!targetId) {
        await replyHtml(ctx, message, "请在用户会话话题内使用 /ban，或使用 <code>/ban 用户ID 备注</code>。备注必填。");
        return;
      }
      const reason = reasonParts.join(" ").trim();
      if (!reason) {
        await replyHtml(
          ctx,
          message,
          "封禁备注必填。用法：在用户话题内发送 <code>/ban 备注</code>，或发送 <code>/ban 用户ID 备注</code>。",
        );
        return;
      }
      await replyHtml(ctx, message, await applyBan(ctx, user.id, targetId, reason));
      return;
    }
    case "banlist": {
      let limit = 20;
      if (args[0]) {
        const parsed = Number.parseInt(args[0], 10);
        if (!Number.isFinite(parsed)) {
          await replyHtml(ctx, message, "用法：<code>/banlist [数量]</code>，数量必须是 1-50。");
          return;
        }
        limit = Math.max(1, Math.min(parsed, 50));
      }
      const banned = await ctx.repo.getBannedUsers(0, limit);
      const total = await ctx.repo.countBannedUsers();
      await replyHtml(ctx, message, buildBanListText(banned, 0, total), adminPanelMarkup());
      return;
    }
    case "unban": {
      const targetId = await targetFromTopicOrArg(ctx, message, args);
      if (!targetId) {
        await replyHtml(ctx, message, "请在用户会话话题内使用 /unban，或使用 <code>/unban 用户ID</code>。");
        return;
      }
      await replyHtml(ctx, message, await applyUnban(ctx, user.id, targetId));
      return;
    }
    case "close": {
      const targetId = await targetFromTopicOrArg(ctx, message, args);
      if (!targetId) {
        await replyHtml(ctx, message, "请在用户会话话题内使用 /close，或使用 <code>/close 用户ID</code>。");
        return;
      }
      await replyHtml(ctx, message, await applyClose(ctx, targetId));
      return;
    }
    case "reopen": {
      const targetId = await targetFromTopicOrArg(ctx, message, args);
      if (!targetId) {
        await replyHtml(ctx, message, "请在用户会话话题内使用 /reopen，或使用 <code>/reopen 用户ID</code>。");
        return;
      }
      await replyHtml(ctx, message, await applyReopen(ctx, targetId));
      return;
    }
    case "clear":
      await handleClear(ctx, message);
      return;
    case "broadcast":
      await handleBroadcast(ctx, message);
      return;
    default:
      return;
  }
}

async function handleClear(ctx: AppContext, message: TelegramMessage): Promise<void> {
  if (!message.message_thread_id) {
    await replyHtml(ctx, message, "请在用户会话话题内使用 /clear。");
    return;
  }
  const targetUser = await ctx.repo.getUserByThread(message.message_thread_id);
  await ctx.telegram.deleteForumTopic(message.chat.id, message.message_thread_id);
  if (ctx.config.deleteTopicAsForeverBan) {
    await ctx.repo.setThreadStatus(message.message_thread_id, "closed");
  } else if (targetUser) {
    await ctx.repo.resetUserTopic(targetUser.user_id);
    await ctx.repo.setThreadStatus(message.message_thread_id, "deleted");
  }
  if (!ctx.config.deleteUserMessagesOnClear || !targetUser) {
    return;
  }
  const messageIds = await ctx.repo.getUserMessageIds(targetUser.user_id);
  for (const chunk of chunked(messageIds)) {
    try {
      await ctx.telegram.deleteMessages(targetUser.user_id, chunk);
    } catch (error) {
      ctx.logger.warning("Failed to delete a chunk of user messages", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

async function handleBroadcast(ctx: AppContext, message: TelegramMessage): Promise<void> {
  if (!message.reply_to_message) {
    await replyHtml(ctx, message, "这条指令需要回复一条消息，被回复的消息将被广播。");
    return;
  }
  await ctx.repo.enqueueBroadcast(message.chat.id, message.reply_to_message.message_id);
  await ctx.env.BROADCAST.getByName("broadcast").kick();
  await replyHtml(ctx, message, "广播任务已加入队列。");
}

export { BAN_PAGE_SIZE, banListMarkup };
