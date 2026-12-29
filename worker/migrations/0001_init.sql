-- Mirrors the Python SQLAlchemy models in db/model.py.
-- Table name formn_status is kept (legacy misspelling) so imported SQLite dumps stay compatible.

CREATE TABLE IF NOT EXISTS "user" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE,
  first_name TEXT,
  last_name TEXT,
  username TEXT,
  is_premium INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT,
  first_seen_at TEXT,
  last_message_at TEXT,
  message_thread_id INTEGER NOT NULL DEFAULT 0,
  is_banned INTEGER NOT NULL DEFAULT 0,
  banned_at TEXT,
  banned_by INTEGER,
  ban_reason TEXT,
  admin_note TEXT
);

CREATE INDEX IF NOT EXISTS ix_user_user_id ON "user" (user_id);
CREATE INDEX IF NOT EXISTS ix_user_username ON "user" (username);
CREATE INDEX IF NOT EXISTS ix_user_thread ON "user" (message_thread_id);

CREATE TABLE IF NOT EXISTS message_map (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_chat_message_id INTEGER NOT NULL,
  group_chat_message_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT
);

CREATE INDEX IF NOT EXISTS ix_message_map_user_msg ON message_map (user_chat_message_id);
CREATE INDEX IF NOT EXISTS ix_message_map_group_msg ON message_map (group_chat_message_id);
CREATE INDEX IF NOT EXISTS ix_message_map_user_id ON message_map (user_id);
CREATE INDEX IF NOT EXISTS ix_message_map_created ON message_map (created_at);

CREATE TABLE IF NOT EXISTS formn_status (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  message_thread_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'opened',
  UNIQUE (chat_id, message_thread_id)
);

CREATE INDEX IF NOT EXISTS ix_formn_status_chat ON formn_status (chat_id);
CREATE INDEX IF NOT EXISTS ix_formn_status_thread ON formn_status (message_thread_id);

CREATE TABLE IF NOT EXISTS media_group_message (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  media_group_id TEXT NOT NULL,
  caption_html TEXT,
  created_at TEXT,
  UNIQUE (chat_id, message_id)
);

CREATE INDEX IF NOT EXISTS ix_media_group_chat ON media_group_message (chat_id);
CREATE INDEX IF NOT EXISTS ix_media_group_id ON media_group_message (media_group_id);

-- Replaces python-telegram-bot PicklePersistence / context.user_data.
CREATE TABLE IF NOT EXISTS user_runtime (
  user_id INTEGER PRIMARY KEY,
  is_human INTEGER NOT NULL DEFAULT 0,
  last_message_time REAL,
  captcha_fail_count INTEGER NOT NULL DEFAULT 0,
  captcha_block_until REAL,
  captcha_state TEXT,
  captcha_verified_at REAL,
  last_captcha_time REAL
);

CREATE TABLE IF NOT EXISTS processed_update (
  update_id INTEGER PRIMARY KEY,
  processed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS broadcast_job (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_chat_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  cursor_user_id INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pending_media_group (
  name TEXT PRIMARY KEY,
  from_chat_id INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  media_group_id TEXT NOT NULL,
  direction TEXT NOT NULL,
  due_at INTEGER NOT NULL
);
