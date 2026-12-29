-- Delivery tracking for album parts, and a retryable webhook claim lifecycle.
ALTER TABLE media_group_message ADD COLUMN delivered INTEGER NOT NULL DEFAULT 0;

ALTER TABLE processed_update ADD COLUMN status TEXT NOT NULL DEFAULT 'done';
