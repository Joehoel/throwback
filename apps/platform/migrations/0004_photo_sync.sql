ALTER TABLE photo_catalogs ADD COLUMN change_cursor TEXT;
ALTER TABLE photo_catalogs ADD COLUMN pending_count INTEGER CHECK (pending_count >= 0);
ALTER TABLE photo_catalogs ADD COLUMN mode TEXT NOT NULL DEFAULT 'full'
  CHECK (mode IN ('full','changes','catchup') AND (mode = 'full' OR phase = 'scanning'));

CREATE TABLE photo_sync_runs (
  catalog_id INTEGER PRIMARY KEY REFERENCES photo_catalogs(id) ON DELETE CASCADE,
  id TEXT NOT NULL UNIQUE CHECK(length(id) = 32),
  connection_id TEXT NOT NULL,
  initial_checkpoint TEXT NOT NULL,
  restart INTEGER NOT NULL CHECK (restart IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed')),
  error TEXT,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  pages INTEGER NOT NULL DEFAULT 0,
  received INTEGER NOT NULL DEFAULT 0,
  changed INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  CHECK ((status = 'failed') = (error IS NOT NULL))
) STRICT;
