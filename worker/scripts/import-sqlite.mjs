#!/usr/bin/env node
/**
 * Convert the Python bot's SQLite file into a data-only D1 import.
 *
 * Usage:
 *   node scripts/import-sqlite.mjs /path/to/db.sqlite3 > dump.sql
 *   npx wrangler d1 execute interactive-bot --remote --file=dump.sql
 *
 * Apply worker/migrations first. This script emits INSERT statements with
 * explicit column names so upgraded SQLite files whose physical column order
 * differs from D1 still import correctly.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const dbPath = process.argv[2];
if (!dbPath) {
  console.error("用法: node scripts/import-sqlite.mjs <sqlite-file>");
  process.exit(1);
}
if (!existsSync(dbPath)) {
  console.error(`找不到数据库文件: ${dbPath}`);
  process.exit(1);
}

const TABLES = {
  user: [
    "id",
    "user_id",
    "first_name",
    "last_name",
    "username",
    "is_premium",
    "updated_at",
    "first_seen_at",
    "last_message_at",
    "message_thread_id",
    "is_banned",
    "banned_at",
    "banned_by",
    "ban_reason",
    "admin_note",
  ],
  message_map: ["id", "user_chat_message_id", "group_chat_message_id", "user_id", "created_at"],
  formn_status: ["id", "chat_id", "message_thread_id", "status"],
  media_group_message: ["id", "chat_id", "message_id", "media_group_id", "caption_html", "created_at"],
};

const DATE_COLUMNS = new Set([
  "updated_at",
  "first_seen_at",
  "last_message_at",
  "banned_at",
  "created_at",
]);

function sqliteJson(sql) {
  const result = spawnSync("sqlite3", ["-json", dbPath, sql], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    console.error(`sqlite3 执行失败: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(result.stderr || "sqlite3 查询失败。请先安装 sqlite3 命令行工具。");
    process.exit(result.status ?? 1);
  }
  const text = result.stdout.trim();
  return text ? JSON.parse(text) : [];
}

function sqlLiteral(value) {
  if (value === null || value === undefined) {
    return "NULL";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "NULL";
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

function normalizeDate(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const parsed = new Date(String(value).includes("T") ? String(value) : `${String(value).replace(" ", "T")}Z`);
  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }
  return parsed.toISOString();
}

const out = [
  "-- Data-only import from the Python bot SQLite database.",
  "-- Apply AFTER worker/migrations.",
];

for (const [table, wanted] of Object.entries(TABLES)) {
  const info = sqliteJson(`PRAGMA table_info("${table}")`);
  if (info.length === 0) {
    continue;
  }
  const available = new Set(info.map((col) => col.name));
  const columns = wanted.filter((name) => available.has(name));
  const rows = sqliteJson(`SELECT ${columns.map((name) => `"${name}"`).join(", ")} FROM "${table}"`);
  for (const row of rows) {
    const values = columns.map((name) => {
      const raw = row[name];
      return sqlLiteral(DATE_COLUMNS.has(name) ? normalizeDate(raw) : raw);
    });
    out.push(
      `INSERT OR IGNORE INTO "${table}" (${columns.map((name) => `"${name}"`).join(", ")}) VALUES (${values.join(", ")});`,
    );
  }
}

process.stdout.write(`${out.join("\n")}\n`);
