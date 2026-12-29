import type { AppConfig } from "./config";
import type { UserRow } from "./db/types";
import { isBanned, isPremium } from "./db/types";
import { escapeHtml, formatUtc } from "./html";

export const BAN_PAGE_SIZE = 10;

export function formatUserLabel(user: UserRow): string {
  const name = [user.first_name, user.last_name].filter(Boolean).join(" ").trim() || "未知用户";
  const username = user.username ? `@${user.username}` : "无 username";
  return `${escapeHtml(name)} / ${escapeHtml(username)} / <code>${user.user_id}</code>`;
}

export function adminHelpText(): string {
  return (
    "<b>管理指令说明</b>\n\n" +
    "<code>/status</code>：查看系统状态。\n" +
    "<code>/stats</code>：查看运营数据统计（今日新增、消息量、活跃会话等）。\n" +
    "<code>/info</code>：在用户话题内查看该用户档案；也支持 <code>/info 用户ID</code>。\n" +
    "<code>/panel</code>：打开用户操作面板（档案 / 封禁 / 关闭会话等按钮）。\n" +
    "<code>/find 用户ID|@用户名</code>：搜索用户并查看档案。\n" +
    "<code>/note 备注内容</code>：记录用户内部备注（<code>/note clear</code> 清空）。\n" +
    "<code>/ban 备注</code>：在用户会话话题内封禁当前用户，备注必填。\n" +
    "<code>/ban 用户ID 备注</code>：封禁指定用户。\n" +
    "<code>/banlist [数量]</code>：查看封禁用户列表（默认 20，最多 50）。\n" +
    "<code>/ban list [数量]</code>：同上，兼容写法。\n" +
    "<code>/unban</code>：在用户会话话题内解除当前用户封禁。\n" +
    "<code>/unban 用户ID</code>：解除指定用户封禁。\n" +
    "<code>/close</code>：关闭当前会话（不删除话题），也支持 <code>/close 用户ID</code>。\n" +
    "<code>/reopen</code>：重新打开当前会话，也支持 <code>/reopen 用户ID</code>。\n" +
    "<code>/clear</code>：删除当前用户会话话题。\n" +
    "<code>/broadcast</code>：回复一条消息后广播给未封禁用户。"
  );
}

export function buildUserProfileText(user: UserRow, messageCount: number): string {
  const member = isPremium(user) ? "🏆 高级会员" : "✈️ 普通会员";
  const lines = [
    "<b>用户档案</b>\n",
    formatUserLabel(user),
    `会员：${member}`,
    `首次联系：${formatUtc(user.first_seen_at)}`,
    `最近消息：${formatUtc(user.last_message_at)}`,
    `累计消息：${messageCount}`,
    `会话话题：${user.message_thread_id || "未创建"}`,
    `内部备注：${user.admin_note ? escapeHtml(user.admin_note) : "无"}`,
  ];
  if (isBanned(user)) {
    lines.push(
      `\n<b>已封禁</b>\n时间：${formatUtc(user.banned_at)}\n` +
        `管理员：<code>${user.banned_by}</code>\n备注：${escapeHtml(user.ban_reason || "无备注")}`,
    );
  } else {
    lines.push("\n状态：正常");
  }
  return lines.join("\n");
}

export function buildBanListText(users: UserRow[], offset: number, total: number): string {
  if (users.length === 0) {
    return offset === 0 ? "当前没有封禁用户。" : "没有更多封禁用户了。";
  }
  const start = offset + 1;
  const lines = [`<b>封禁用户列表</b>（${start}-${offset + users.length} / 共 ${total}）`];
  users.forEach((item, index) => {
    const reason = escapeHtml((item.ban_reason || "无备注").slice(0, 80));
    const bannedBy = item.banned_by ? `<code>${item.banned_by}</code>` : "未知管理员";
    lines.push(
      `\n${start + index}. ${formatUserLabel(item)}\n` +
        `时间：${formatUtc(item.banned_at)}\n` +
        `管理员：${bannedBy}\n` +
        `备注：${reason}`,
    );
  });
  let text = lines.join("\n");
  while (text.length > 4000 && lines.length > 2) {
    lines.pop();
    text = `${lines.join("\n")}\n\n列表过长，已截断。请使用翻页或减小数量。`;
  }
  return text;
}

export function buildStatsText(
  appName: string,
  stats: {
    totalUsers: number;
    todayUsers: number;
    todayMessages: number;
    openTopics: number;
    banned: number;
    totalMessages: number;
  },
): string {
  return (
    `<b>${escapeHtml(appName)} 运营统计</b>（UTC）\n\n` +
    `累计用户：${stats.totalUsers}\n` +
    `今日新增用户：${stats.todayUsers}\n` +
    `今日消息（双向）：${stats.todayMessages}\n` +
    `活跃会话：${stats.openTopics}\n` +
    `封禁用户：${stats.banned}\n` +
    `累计消息映射：${stats.totalMessages}`
  );
}

export function buildStatusText(
  config: AppConfig,
  data: {
    groupTitle: string;
    groupOk: boolean;
    dbOk: boolean;
    dbError: string;
    totalUsers: number;
    bannedUsers: number;
    openTopics: number;
    closedTopics: number;
    deletedTopics: number;
    messageMaps: number;
  },
): string {
  return (
    `<b>${escapeHtml(config.appName)} 状态</b>\n\n` +
    `Bot：online\n` +
    `后台群：${escapeHtml(data.groupTitle)} (<code>${config.adminGroupId}</code>)\n` +
    `后台群检查：${data.groupOk ? "ok" : "failed"}\n` +
    `数据库：${data.dbOk ? "ok" : "failed"}\n` +
    `管理员数：${config.adminUserIds.length}\n` +
    `已记录用户：${data.totalUsers}\n` +
    `封禁用户：${data.bannedUsers}\n` +
    `话题：opened=${data.openTopics} closed=${data.closedTopics} deleted=${data.deletedTopics}\n` +
    `消息映射：${data.messageMaps}\n` +
    `验证码：${config.disableCaptcha ? "disabled" : "enabled"}\n` +
    `消息间隔：${config.messageInterval}s\n` +
    `媒体组延迟：${config.mediaGroupDelay}s` +
    (data.dbError ? `\n\n错误：<code>${escapeHtml(data.dbError)}</code>` : "")
  );
}

export function captchaText(state: {
  prompt?: string;
  solution?: string[];
  progress?: string[];
  expires_at: number;
}): string {
  const lines = [
    "<b>安全验证</b>\n",
    "为保障服务质量，请先完成验证。验证通过后，系统将为您建立正式对话。\n",
    state.prompt ?? "请完成下方验证。",
  ];
  if ((state.solution ?? []).length > 1) {
    const progress = (state.progress ?? []).join(" ") || "尚未选择";
    lines.push(`当前选择：<code>${escapeHtml(progress)}</code>`);
  }
  lines.push(`有效期至：${formatUtc(state.expires_at * 1000)}`);
  return lines.join("\n");
}

export const ADMIN_COMMANDS: Array<{ command: string; description: string }> = [
  { command: "status", description: "查看机器人运行状态" },
  { command: "stats", description: "查看运营数据统计" },
  { command: "info", description: "查看用户档案（话题内 /info）" },
  { command: "panel", description: "打开用户操作面板（话题内 /panel）" },
  { command: "find", description: "按 ID 或用户名搜索用户" },
  { command: "note", description: "记录用户内部备注（话题内 /note 内容）" },
  { command: "ban", description: "封禁用户（话题内 /ban 备注）" },
  { command: "unban", description: "解除用户封禁" },
  { command: "banlist", description: "查看已封禁用户列表" },
  { command: "close", description: "关闭当前会话（不删除话题）" },
  { command: "reopen", description: "重新打开当前会话" },
  { command: "clear", description: "删除当前用户会话话题" },
  { command: "broadcast", description: "广播被回复的消息" },
  { command: "help", description: "查看管理指令说明" },
];

export const PRIVATE_COMMANDS: Array<{ command: string; description: string }> = [
  { command: "start", description: "开始使用 / 完成安全验证" },
];
