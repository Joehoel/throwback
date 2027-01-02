ALTER TABLE photo_sync_runs ADD COLUMN part INTEGER NOT NULL DEFAULT 0 CHECK (part >= 0);
ALTER TABLE photo_sync_runs ADD COLUMN recoveries INTEGER NOT NULL DEFAULT 0 CHECK (recoveries >= 0);
ALTER TABLE photo_sync_runs ADD COLUMN started_at INTEGER;

UPDATE photo_sync_runs SET started_at = updated_at;

CREATE INDEX sync_due ON photo_sync_runs(updated_at)
  WHERE status IN ('queued','running');
