#!/usr/bin/env node
/**
 * Convert the Python bot's SQLite file into a D1-compatible SQL dump.
 *
 * Usage:
 *   node scripts/import-sqlite.mjs /path/to/db.sqlite3 > dump.sql
 *   npx wrangler d1 execute interactive-bot --remote --file=dump.sql
 *
 * Requires the sqlite3 CLI. Does not deploy or upload anything by itself.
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

const dumped = spawnSync("sqlite3", [dbPath, ".dump"], { encoding: "utf8" });
if (dumped.status !== 0) {
  console.error(dumped.stderr || "sqlite3 .dump 失败。请先安装 sqlite3 命令行工具。");
  process.exit(dumped.status ?? 1);
}

const skipTables = new Set(["sqlite_sequence"]);
const lines = dumped.stdout.split("\n");
const out = [];
for (const line of lines) {
  if (line === "BEGIN TRANSACTION;" || line === "COMMIT;") {
    continue;
  }
  if (line.startsWith("CREATE TABLE _cf_KV")) {
    continue;
  }
  const createMatch = /^CREATE TABLE (?:IF NOT EXISTS )?["']?(\w+)["']?/i.exec(line);
  if (createMatch && skipTables.has(createMatch[1])) {
    continue;
  }
  out.push(line);
}

process.stdout.write(
  [
    "-- Imported from the Python bot SQLite database.",
    "-- Apply AFTER worker/migrations/0001_init.sql.",
    "-- Extra tables user_runtime / processed_update / broadcast_job / pending_media_group",
    "-- are created by the D1 migration and are not present in the original SQLite file.",
    ...out,
    "",
  ].join("\n"),
);
