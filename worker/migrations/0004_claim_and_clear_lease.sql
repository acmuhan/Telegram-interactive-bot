ALTER TABLE processed_update ADD COLUMN claim_token TEXT;
CREATE INDEX IF NOT EXISTS ix_processed_update_processed_at ON processed_update (processed_at);

ALTER TABLE clear_job ADD COLUMN max_message_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clear_job ADD COLUMN lease_until INTEGER NOT NULL DEFAULT 0;
