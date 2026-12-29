# Telegram 双向客服机器人 · Cloudflare Workers 版

这是原 Python 机器人（`python-telegram-bot` 长轮询 + SQLAlchemy/SQLite）的 Cloudflare Workers 重写。Python 实现仍保留在仓库根目录，本目录只包含 Workers 版本。

原项目： [MiHaKun/Telegram-interactive-bot](https://github.com/MiHaKun/Telegram-interactive-bot)  
本仓库是其 fork。许可证仍为 Apache-2.0。原作者：米哈 [@MrMiHa](https://t.me/MrMiHa)。

English docs: [README.md](./README.md)

## 架构

- Telegram **Webhook**（校验 `X-Telegram-Bot-Api-Secret-Token`）
- **D1** 保存用户、消息映射、话题状态、媒体组、验证码运行时状态
- **Durable Objects**
  - `UserGate`：按用户串行创建论坛话题，避免并发首条消息开出重复话题
  - `MediaGroupRelay`：相册按 `MEDIA_GROUP_DELAY` 秒聚合（Cron 最快 1 分钟，无法替代 3 秒延迟）
  - `BroadcastRunner`：广播按批次发送，遵守 Telegram 频率限制和 Workers 子请求上限
- **Cron Triggers**
  - 每分钟：补发到期相册、继续未完成的广播
  - 每小时：按 `IDLE_CLOSE_HOURS` 关闭闲置会话

未使用 KV。验证码状态写入 D1，因此不再需要 `ENABLE_PICKLE_PERSISTENCE`。

## 准备

1. 安装 Node.js 20+。
2. 登录 Cloudflare：`npx wrangler login`。
3. 创建 D1 数据库：

```bash
cd worker
npm install
npx wrangler d1 create interactive-bot
```

把返回的 `database_id` 填进 `wrangler.jsonc` 的占位 UUID。

4. 应用迁移：

```bash
npx wrangler d1 migrations apply interactive-bot --remote
```

5. 配置密钥（不要写进 `wrangler.jsonc`）：

```bash
npx wrangler secret put BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET
```

`WEBHOOK_SECRET` 请使用足够长的随机字符串。

6. 按需修改 `wrangler.jsonc` 里的 `vars`，字段与原来的 `.env` 对应：

| 变量 | 说明 |
| --- | --- |
| `APP_NAME` | 状态页显示名 |
| `WELCOME_MESSAGE` | 用户欢迎语 |
| `ADMIN_GROUP_ID` | 后台论坛群 ID |
| `ADMIN_USER_IDS` | 管理员用户 ID，逗号分隔 |
| `DELETE_TOPIC_AS_FOREVER_BAN` | 删除话题是否视为永久封禁 |
| `DELETE_USER_MESSAGE_ON_CLEAR_CMD` | `/clear` 是否删除用户侧消息 |
| `DISABLE_CAPTCHA` | 是否关闭安全验证 |
| `MESSAGE_INTERVAL` | 用户发消息最小间隔（秒） |
| `CAPTCHA_COOLDOWN_SECONDS` | 验证失败基础等待时间 |
| `MEDIA_GROUP_DELAY` | 相册聚合延迟（秒） |
| `IDLE_CLOSE_HOURS` | 闲置自动关闭小时数，0 为关闭 |
| `LOG_LEVEL` | DEBUG / INFO / WARNING / ERROR |

本地开发可复制 `.dev.vars.example` 为 `.dev.vars`。

## 部署

本任务要求**不要实际部署**。准备好账号后可自行执行：

```bash
npx wrangler deploy
```

然后注册 Webhook 和命令菜单：

```bash
BOT_TOKEN=... \
WEBHOOK_SECRET=... \
WORKER_URL=https://telegram-interactive-bot.<subdomain>.workers.dev \
ADMIN_GROUP_ID=-100... \
npm run webhook:register
```

## 从现有 SQLite 迁移

```bash
node scripts/import-sqlite.mjs ../data/db.sqlite3 > dump.sql
npx wrangler d1 execute interactive-bot --remote --file=dump.sql
```

请先应用 `migrations/0001_init.sql`。导入脚本会去掉 SQLite dump 里 D1 不接受的事务语句。验证码运行时表是新表，旧 pickle 不会导入；用户需要重新完成一次验证（若未关闭验证码）。

## 本地检查

```bash
npm run typecheck
npm run lint
npm test
npx wrangler d1 migrations apply interactive-bot --local
npx wrangler dev
```

## 套餐说明

- 免费版每次调用大约 10ms CPU、50 个外部子请求。单条转发通常够用，但创建话题、广播、批量删消息更容易触顶。
- 生产环境建议使用 Workers Paid。
- 广播按每批 20 名用户发送，并由 Durable Object 闹钟继续，避免一次调用打满限额。

## 与 Python 版的差异

见拉取请求说明中的功能清单。主要差异：长轮询改为 Webhook；pickle 改为 D1；相册延迟由 Durable Object 闹钟实现。
