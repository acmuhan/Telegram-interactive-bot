# Telegram interactive bot · Cloudflare Workers

This directory is a Cloudflare Workers rewrite of the Python bot (`python-telegram-bot` long polling + SQLAlchemy/SQLite). The original Python implementation stays at the repository root and is not removed.

Upstream project: [MiHaKun/Telegram-interactive-bot](https://github.com/MiHaKun/Telegram-interactive-bot)  
This repository is a fork. The license remains Apache-2.0. Original author: MiHa [@MrMiHa](https://t.me/MrMiHa).

中文文档：[README.zh.md](./README.zh.md)

## Architecture

- Telegram **webhook** that verifies `X-Telegram-Bot-Api-Secret-Token`
- **D1** for users, message maps, topic status, media groups, and captcha runtime state
- **Durable Objects**
  - `UserGate`: serializes forum-topic creation per user so concurrent first messages cannot open duplicate topics
  - `MediaGroupRelay`: aggregates albums after `MEDIA_GROUP_DELAY` seconds (Cron Triggers cannot run faster than once a minute)
  - `BroadcastRunner`: sends `/broadcast` in small batches to respect Telegram flood limits and Workers subrequest caps
- **Cron Triggers**
  - every minute: flush overdue albums and continue unfinished broadcasts
  - hourly: close idle topics when `IDLE_CLOSE_HOURS` is greater than 0

KV is not used. Captcha state lives in D1, so `ENABLE_PICKLE_PERSISTENCE` is unnecessary.

## Setup

1. Install Node.js 22.19 or later.
2. Log in: `npx wrangler login`.
3. Create the D1 database:

```bash
cd worker
npm install
npx wrangler d1 create interactive-bot
```

Put the returned `database_id` into the placeholder UUID in `wrangler.jsonc`.

4. Apply migrations:

```bash
npx wrangler d1 migrations apply interactive-bot --remote
```

5. Set secrets (never commit them):

```bash
npx wrangler secret put BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET
```

Use a long random value for `WEBHOOK_SECRET`.

6. Edit `vars` in `wrangler.jsonc`. They match the original `.env` keys:

| Variable | Meaning |
| --- | --- |
| `APP_NAME` | Name shown on the status page |
| `WELCOME_MESSAGE` | User welcome text |
| `ADMIN_GROUP_ID` | Admin forum group id |
| `ADMIN_USER_IDS` | Comma-separated admin user ids |
| `DELETE_TOPIC_AS_FOREVER_BAN` | Treat topic deletion as a permanent ban |
| `DELETE_USER_MESSAGE_ON_CLEAR_CMD` | `/clear` also deletes the user-side messages |
| `DISABLE_CAPTCHA` | Skip human verification |
| `MESSAGE_INTERVAL` | Minimum seconds between user messages |
| `CAPTCHA_COOLDOWN_SECONDS` | Base captcha failure cooldown |
| `MEDIA_GROUP_DELAY` | Album aggregation delay in seconds |
| `IDLE_CLOSE_HOURS` | Auto-close idle sessions; `0` disables |
| `LOG_LEVEL` | DEBUG / INFO / WARNING / ERROR |

For local development, copy `.dev.vars.example` to `.dev.vars`.

## Deploy

This change set is **not deployed**. When you are ready:

```bash
npx wrangler deploy
```

Then register the webhook and command menus:

```bash
BOT_TOKEN=... \
WEBHOOK_SECRET=... \
WORKER_URL=https://telegram-interactive-bot.<subdomain>.workers.dev \
ADMIN_GROUP_ID=-100... \
npm run webhook:register
```

## Import an existing SQLite database

```bash
node scripts/import-sqlite.mjs ../data/db.sqlite3 > dump.sql
npx wrangler d1 execute interactive-bot --remote --file=dump.sql
```

Apply the D1 migrations first. The import script writes data-only `INSERT` statements with explicit column names and normalized timestamps. Captcha runtime state is a new table; old pickle files are not imported, so users complete verification once more unless captcha is disabled.

## Local checks

```bash
npm run typecheck
npm run lint
npm test
npx wrangler d1 migrations apply interactive-bot --local
npx wrangler dev
```

## Plan notes

- The free plan allows about 10 ms CPU and 50 external subrequests per invocation. A single relay usually fits; topic creation, broadcasts, and bulk deletes are tighter.
- Workers Paid is recommended for production.
- Broadcasts send 20 users per batch and continue from a Durable Object alarm.

## Differences from the Python bot

See the pull request feature checklist. The main platform changes are webhook instead of long polling, D1 instead of pickle/SQLite files, and Durable Object alarms for album debouncing.
