-- Rotate album fallback so a few failing groups cannot starve the rest.
ALTER TABLE pending_media_group ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS ix_pending_media_group_attempts ON pending_media_group (attempts, due_at);
