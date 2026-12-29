import type { AppContext } from "../app";
import { isAdmin } from "../config";
import type { UserRow } from "../db/types";
import { escapeHtml } from "../html";
import { adminPanelMarkup, banListMarkup, userOpsMarkup } from "../markup";
import { safeEditText } from "../telegram/client";
import type { TelegramCallbackQuery } from "../telegram/types";
import { adminHelpText, BAN_PAGE_SIZE, buildBanListText, buildUserProfileText } from "../texts";
import { collectStats, collectStatus } from "./admin-commands";
import { handleCaptchaCallback } from "./captcha";
import { applyBan, applyClose, applyReopen, applyUnban } from "./sessions";

async function editQuery(
  ctx: AppContext,
  query: TelegramCallbackQuery,
  text: string,
  markup?: ReturnType<typeof adminPanelMarkup>,
): Promise<void> {
  if (!query.message) {
    return;
  }
  await safeEditText(
    ctx.telegram,
    query.message.chat.id,
    query.message.message_id,
    text,
    { parse_mode: "HTML", reply_markup: markup },
    async () => {
      await ctx.telegram.sendMessage(query.message!.chat.id, text, {
        parse_mode: "HTML",
        reply_markup: markup,
        message_thread_id: query.message!.message_thread_id,
      });
    },
  );
}

async function renderUserPanel(
  ctx: AppContext,
  query: TelegramCallbackQuery,
  targetUserId: number,
  noteLine = "",
): Promise<void> {
  const target = await ctx.repo.getUserById(targetUserId);
  if (!target) {
    await editQuery(ctx, query, `未找到用户 <code>${targetUserId}</code>。`);
    return;
  }
  const count = await ctx.repo.countUserMessages(target.user_id);
  let text = buildUserProfileText(target, count);
  if (noteLine) {
    text = `${noteLine}\n\n${text}`;
  }
  await editQuery(ctx, query, text, userOpsMarkup(target));
}

async function handleUserOp(
  ctx: AppContext,
  query: TelegramCallbackQuery,
  op: string,
  targetUserId: number,
): Promise<void> {
  if (op === "info") {
    await ctx.telegram.answerCallbackQuery(query.id);
    await renderUserPanel(ctx, query, targetUserId);
    return;
  }
  if (op === "ban") {
    await ctx.telegram.answerCallbackQuery(query.id);
    const target = await ctx.repo.getUserById(targetUserId);
    const label = target ? formatLabel(target) : `<code>${targetUserId}</code>`;
    await editQuery(
      ctx,
      query,
      `确认封禁该用户吗？\n${label}\n\n封禁会关闭其会话并禁止其继续使用本服务。`,
      {
        inline_keyboard: [
          [
            { text: "✅ 确认封禁", callback_data: `admin:op:banyes:${targetUserId}` },
            { text: "取消", callback_data: `admin:op:info:${targetUserId}` },
          ],
        ],
      },
    );
    return;
  }
  if (op === "banyes") {
    const result = await applyBan(ctx, query.from.id, targetUserId, "通过会话按钮快捷封禁");
    await ctx.telegram.answerCallbackQuery(query.id, "操作完成。");
    await renderUserPanel(ctx, query, targetUserId, result);
    return;
  }
  if (op === "unban") {
    const result = await applyUnban(ctx, query.from.id, targetUserId);
    await ctx.telegram.answerCallbackQuery(query.id, "操作完成。");
    await renderUserPanel(ctx, query, targetUserId, result);
    return;
  }
  if (op === "close") {
    const result = await applyClose(ctx, targetUserId);
    await ctx.telegram.answerCallbackQuery(query.id, "操作完成。");
    await renderUserPanel(ctx, query, targetUserId, result);
    return;
  }
  if (op === "reopen") {
    const result = await applyReopen(ctx, targetUserId);
    await ctx.telegram.answerCallbackQuery(query.id, "操作完成。");
    await renderUserPanel(ctx, query, targetUserId, result);
    return;
  }
  await ctx.telegram.answerCallbackQuery(query.id, "请求无效。");
}

function formatLabel(user: UserRow): string {
  const name = [user.first_name, user.last_name].filter(Boolean).join(" ").trim() || "未知用户";
  const username = user.username ? `@${user.username}` : "无 username";
  return `${escapeHtml(name)} / ${escapeHtml(username)} / <code>${user.user_id}</code>`;
}

export async function handleCallback(ctx: AppContext, query: TelegramCallbackQuery): Promise<void> {
  const data = query.data ?? "";
  if (data.startsWith("captcha:")) {
    await handleCaptchaCallback(ctx, query);
    return;
  }
  if (data.startsWith("guide:")) {
    await ctx.telegram.answerCallbackQuery(query.id, "请直接发送您的问题，我们会尽快回复。", true);
    return;
  }
  if (!data.startsWith("admin:")) {
    await ctx.telegram.answerCallbackQuery(query.id, "请求无效。");
    return;
  }
  if (!isAdmin(ctx.config, query.from.id)) {
    await ctx.telegram.answerCallbackQuery(query.id, "您没有权限执行此操作。", true);
    return;
  }

  const parts = data.split(":");
  const action = parts[1];
  if (action === "status") {
    await ctx.telegram.answerCallbackQuery(query.id, "正在获取状态。");
    await editQuery(ctx, query, await collectStatus(ctx), adminPanelMarkup());
    return;
  }
  if (action === "stats") {
    await ctx.telegram.answerCallbackQuery(query.id, "正在获取统计。");
    await editQuery(ctx, query, await collectStats(ctx), adminPanelMarkup());
    return;
  }
  if (action === "help") {
    await ctx.telegram.answerCallbackQuery(query.id, "正在打开管理说明。");
    await editQuery(ctx, query, adminHelpText(), adminPanelMarkup());
    return;
  }
  if (action === "panel") {
    await ctx.telegram.answerCallbackQuery(query.id);
    await editQuery(
      ctx,
      query,
      `<b>${escapeHtml(ctx.config.appName)} 管理面板</b>\n\n请选择下方操作。`,
      adminPanelMarkup(),
    );
    return;
  }
  if (action === "banlist") {
    const offset = parts[2] && /^\d+$/.test(parts[2]) ? Number.parseInt(parts[2], 10) : 0;
    await ctx.telegram.answerCallbackQuery(query.id, "正在获取封禁列表。");
    const total = await ctx.repo.countBannedUsers();
    const shown = Math.max(0, Math.min(BAN_PAGE_SIZE, total - offset));
    const users = await ctx.repo.getBannedUsers(offset, BAN_PAGE_SIZE);
    await editQuery(ctx, query, buildBanListText(users, offset, total), banListMarkup(offset, shown, total));
    return;
  }
  if (action === "op" && parts.length === 4 && parts[2] && parts[3] && /^-?\d+$/.test(parts[3])) {
    await handleUserOp(ctx, query, parts[2], Number.parseInt(parts[3], 10));
    return;
  }
  await ctx.telegram.answerCallbackQuery(query.id, "请求无效。");
}
