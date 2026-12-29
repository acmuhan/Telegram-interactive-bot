import type { UserRow } from "./db/types";
import { isBanned } from "./db/types";
import type { InlineKeyboardMarkup } from "./telegram/types";
import { BAN_PAGE_SIZE } from "./texts";

export function adminPanelMarkup(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: "系统状态", callback_data: "admin:status" },
        { text: "数据统计", callback_data: "admin:stats" },
      ],
      [
        { text: "封禁列表", callback_data: "admin:banlist" },
        { text: "管理指令说明", callback_data: "admin:help" },
      ],
    ],
  };
}

export function userOpsMarkup(target: UserRow): InlineKeyboardMarkup {
  const uid = target.user_id;
  const primary = [{ text: "📇 档案", callback_data: `admin:op:info:${uid}` }];
  if (isBanned(target)) {
    primary.push({ text: "✅ 解封", callback_data: `admin:op:unban:${uid}` });
  } else {
    primary.push({ text: "🚫 封禁", callback_data: `admin:op:ban:${uid}` });
  }
  return {
    inline_keyboard: [
      primary,
      [
        { text: "🔒 关闭会话", callback_data: `admin:op:close:${uid}` },
        { text: "🔓 重开会话", callback_data: `admin:op:reopen:${uid}` },
      ],
    ],
  };
}

export function userStartMarkup(userId: number): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "开始安全验证", callback_data: `captcha:${userId}:refresh:0` }]],
  };
}

export function captchaMarkup(
  userId: number,
  options: string[],
  challengeId: number,
): InlineKeyboardMarkup {
  const stamp = String(Math.floor(challengeId));
  const buttons = options.map((opt) => ({
    text: opt,
    callback_data: `captcha:${userId}:digit:${opt}:${stamp}`,
  }));
  const rows: InlineKeyboardMarkup["inline_keyboard"] = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(buttons.slice(i, i + 5));
  }
  rows.push([{ text: "刷新验证题", callback_data: `captcha:${userId}:refresh:0` }]);
  return { inline_keyboard: rows };
}

export function banListMarkup(offset: number, shown: number, total: number): InlineKeyboardMarkup {
  const nav: InlineKeyboardMarkup["inline_keyboard"][number] = [];
  if (offset > 0) {
    nav.push({
      text: "⬅️ 上一页",
      callback_data: `admin:banlist:${Math.max(offset - BAN_PAGE_SIZE, 0)}`,
    });
  }
  if (offset + shown < total) {
    nav.push({ text: "下一页 ➡️", callback_data: `admin:banlist:${offset + BAN_PAGE_SIZE}` });
  }
  const rows: InlineKeyboardMarkup["inline_keyboard"] = [];
  if (nav.length > 0) {
    rows.push(nav);
  }
  rows.push([{ text: "🔙 返回面板", callback_data: "admin:panel" }]);
  return { inline_keyboard: rows };
}

export function contactCardMarkup(user: {
  id: number;
  username?: string | null;
  is_premium?: boolean | number;
}): InlineKeyboardMarkup {
  const premium = user.is_premium === true || user.is_premium === 1;
  const rows: InlineKeyboardMarkup["inline_keyboard"] = [
    [
      {
        text: premium ? "🏆 高级会员" : "✈️ 普通会员",
        url: "https://github.com/acmuhan/Telegram-interactive-bot",
      },
    ],
  ];
  if (user.username) {
    rows.push([{ text: "👤 直接联络", url: `https://t.me/${user.username}` }]);
  }
  rows.push(
    [
      { text: "📇 档案", callback_data: `admin:op:info:${user.id}` },
      { text: "🚫 封禁", callback_data: `admin:op:ban:${user.id}` },
    ],
    [
      { text: "🔒 关闭会话", callback_data: `admin:op:close:${user.id}` },
      { text: "🔓 重开会话", callback_data: `admin:op:reopen:${user.id}` },
    ],
  );
  return { inline_keyboard: rows };
}
