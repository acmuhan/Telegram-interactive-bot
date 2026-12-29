-- Continuation state for /clear deletes and hourly idle-close batches.
CREATE TABLE IF NOT EXISTS clear_job (
  user_id INTEGER PRIMARY KEY,
  next_offset INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS maintenance_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
