import type { AppContext } from "../app";
import {
  captchaPenaltySeconds,
  newCaptcha,
  parseCaptchaState,
  type CaptchaState,
} from "../captcha";
import type { UserRuntimeRow } from "../db/types";
import { captchaMarkup } from "../markup";
import { safeEditText } from "../telegram/client";
import type { TelegramCallbackQuery, TelegramMessage } from "../telegram/types";
import { captchaText } from "../texts";

export async function sendCaptchaChallenge(
  ctx: AppContext,
  chatId: number,
  userId: number,
  options: { forceNew?: boolean; query?: TelegramCallbackQuery } = {},
): Promise<void> {
  const runtime = await ctx.repo.getRuntime(userId);
  const now = Date.now() / 1000;
  let state = parseCaptchaState(runtime.captcha_state);
  if (options.forceNew || !state || state.expires_at <= now) {
    state = newCaptcha(now);
    runtime.captcha_state = JSON.stringify(state);
    runtime.last_captcha_time = now;
    await ctx.repo.saveRuntime(runtime);
  }
  const text = captchaText(state);
  const markup = captchaMarkup(userId, state.options, state.created_at);
  if (options.query?.message) {
    const message = options.query.message;
    await safeEditText(
      ctx.telegram,
      message.chat.id,
      message.message_id,
      text,
      { reply_markup: markup, parse_mode: "HTML" },
      async () => {
        await ctx.telegram.sendMessage(chatId, text, { reply_markup: markup, parse_mode: "HTML" });
      },
    );
    return;
  }
  await ctx.telegram.sendMessage(chatId, text, { reply_markup: markup, parse_mode: "HTML" });
}

export async function checkHuman(
  ctx: AppContext,
  message: TelegramMessage,
  userId: number,
): Promise<boolean> {
  const runtime = await ctx.repo.getRuntime(userId);
  if (runtime.is_human === 1) {
    return true;
  }
  const now = Date.now() / 1000;
  const blockedUntil = runtime.captcha_block_until ?? 0;
  if (blockedUntil > now) {
    const remain = Math.floor(blockedUntil - now);
    await ctx.telegram.sendMessage(
      message.chat.id,
      `验证失败次数过多，请在 <code>${remain}</code> 秒后重试。`,
      { parse_mode: "HTML", reply_to_message_id: message.message_id },
    );
    return false;
  }
  await sendCaptchaChallenge(ctx, message.chat.id, userId, { forceNew: false });
  return false;
}

export async function handleCaptchaCallback(ctx: AppContext, query: TelegramCallbackQuery): Promise<void> {
  const parts = query.data?.split(":") ?? [];
  if ((parts.length !== 4 && parts.length !== 5) || parts[0] !== "captcha") {
    await ctx.telegram.answerCallbackQuery(query.id, "验证请求无效。");
    return;
  }
  const userId = parts[1];
  const action = parts[2];
  const value = parts[3];
  const challengeId = parts[4];
  if (userId !== String(query.from.id)) {
    await ctx.telegram.answerCallbackQuery(query.id, "该验证不属于当前用户。", true);
    return;
  }
  const chatId = query.message?.chat.id;
  if (!chatId || !action || value === undefined) {
    await ctx.telegram.answerCallbackQuery(query.id, "验证请求无效。");
    return;
  }

  const runtime = await ctx.repo.getRuntime(query.from.id);
  const now = Date.now() / 1000;
  const blockedUntil = runtime.captcha_block_until ?? 0;
  if (blockedUntil > now) {
    const remain = Math.floor(blockedUntil - now);
    await ctx.telegram.answerCallbackQuery(query.id, `验证已暂时锁定，请 ${remain} 秒后重试。`, true);
    return;
  }

  if (action === "refresh") {
    await ctx.telegram.answerCallbackQuery(query.id, "验证题已刷新。");
    await sendCaptchaChallenge(ctx, chatId, query.from.id, { forceNew: true, query });
    return;
  }

  const state = parseCaptchaState(runtime.captcha_state);
  if (!state || state.expires_at <= now) {
    await ctx.telegram.answerCallbackQuery(query.id, "验证题已过期，已为您刷新。");
    await sendCaptchaChallenge(ctx, chatId, query.from.id, { forceNew: true, query });
    return;
  }
  if (challengeId && challengeId !== String(Math.floor(state.created_at))) {
    await ctx.telegram.answerCallbackQuery(query.id, "验证题已更新，请使用最新题目。");
    await sendCaptchaChallenge(ctx, chatId, query.from.id, { query });
    return;
  }
  if (action !== "digit") {
    await ctx.telegram.answerCallbackQuery(query.id, "验证请求无效。");
    return;
  }

  await applyCaptchaDigit(ctx, query, runtime, state, value, chatId, now);
}

async function applyCaptchaDigit(
  ctx: AppContext,
  query: TelegramCallbackQuery,
  runtime: UserRuntimeRow,
  state: CaptchaState,
  value: string,
  chatId: number,
  now: number,
): Promise<void> {
  const progress = [...state.progress];
  const expected = progress.length < state.solution.length ? state.solution[progress.length] : undefined;
  if (value !== expected) {
    const failCount = runtime.captcha_fail_count + 1;
    const penalty = captchaPenaltySeconds(failCount, ctx.config.captchaCooldownSeconds);
    runtime.captcha_fail_count = failCount;
    runtime.captcha_block_until = now + penalty;
    runtime.captcha_state = JSON.stringify(newCaptcha(now));
    await ctx.repo.saveRuntime(runtime);
    await ctx.telegram.answerCallbackQuery(query.id, `验证失败，请 ${penalty} 秒后重试。`, true);
    if (query.message) {
      await safeEditText(
        ctx.telegram,
        query.message.chat.id,
        query.message.message_id,
        "<b>安全验证未通过</b>\n\n" +
          `请在 <code>${penalty}</code> 秒后重新验证。连续失败会延长等待时间。`,
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [[{ text: "重新验证", callback_data: `captcha:${query.from.id}:refresh:0` }]],
          },
        },
      );
    }
    return;
  }

  progress.push(value);
  state.progress = progress;
  runtime.captcha_state = JSON.stringify(state);
  if (progress.join("\0") === state.solution.join("\0")) {
    runtime.is_human = 1;
    runtime.captcha_verified_at = now;
    runtime.captcha_state = null;
    runtime.captcha_block_until = null;
    runtime.captcha_fail_count = 0;
    runtime.last_captcha_time = null;
    await ctx.repo.saveRuntime(runtime);
    await ctx.telegram.answerCallbackQuery(query.id, "验证已通过。");
    if (query.message) {
      await safeEditText(
        ctx.telegram,
        query.message.chat.id,
        query.message.message_id,
        "<b>验证已通过</b>\n\n您现在可以发送消息，系统将为您建立正式对话。",
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [[{ text: "💬 开始咨询", callback_data: "guide:start" }]],
          },
        },
      );
    }
    return;
  }

  await ctx.repo.saveRuntime(runtime);
  await ctx.telegram.answerCallbackQuery(query.id, "选择已记录，请继续。");
  await sendCaptchaChallenge(ctx, chatId, query.from.id, { query });
}
