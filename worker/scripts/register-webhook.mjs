#!/usr/bin/env node
/**
 * Register the Telegram webhook and bot command menus.
 *
 * Usage:
 *   BOT_TOKEN=... WEBHOOK_SECRET=... WORKER_URL=https://example.workers.dev \
 *   ADMIN_GROUP_ID=-100... node scripts/register-webhook.mjs
 *
 * Secrets are read from the environment, never from argv.
 */

const token = process.env.BOT_TOKEN;
const secret = process.env.WEBHOOK_SECRET;
const workerUrl = process.env.WORKER_URL;
const adminGroupId = process.env.ADMIN_GROUP_ID;

if (!token || !secret || !workerUrl) {
  console.error("需要环境变量 BOT_TOKEN、WEBHOOK_SECRET、WORKER_URL。");
  process.exit(1);
}

const webhookUrl = `${workerUrl.replace(/\/$/, "")}/telegram`;

async function call(method, payload) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await response.json();
  if (!body.ok) {
    throw new Error(`${method} failed: ${body.description ?? response.status}`);
  }
  return body.result;
}

const privateCommands = [{ command: "start", description: "开始使用 / 完成安全验证" }];
const adminCommands = [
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

await call("setWebhook", {
  url: webhookUrl,
  secret_token: secret,
  allowed_updates: ["message", "callback_query"],
});
await call("setMyCommands", { commands: privateCommands, scope: { type: "default" } });
await call("setMyCommands", { commands: privateCommands, scope: { type: "all_private_chats" } });
if (adminGroupId) {
  await call("setMyCommands", {
    commands: adminCommands,
    scope: { type: "chat", chat_id: Number(adminGroupId) },
  });
}
await call("setChatMenuButton", { menu_button: { type: "commands" } });

console.log(`Webhook registered: ${webhookUrl}`);
