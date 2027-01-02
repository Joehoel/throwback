ALTER TABLE photo_sources RENAME TO photo_connections;

CREATE TABLE photo_sources (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))) CHECK (length(id) = 32),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (length(provider) BETWEEN 1 AND 64),
  external_id TEXT NOT NULL CHECK (length(external_id) BETWEEN 1 AND 512),
  UNIQUE (account_id, provider, external_id)
) STRICT;

INSERT INTO photo_sources (account_id, provider, external_id)
  SELECT account_id, provider, external_id FROM photo_connections;

CREATE VIEW connected_sources AS
  SELECT s.id AS source_id, s.account_id, s.provider, c.id AS connection_id, c.collection_id, c.collection_name
  FROM photo_sources s JOIN photo_connections c USING (account_id, provider, external_id);

CREATE TABLE photo_catalogs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  connection_id TEXT NOT NULL UNIQUE REFERENCES photo_connections(id) ON UPDATE CASCADE ON DELETE CASCADE,
  collection_id TEXT NOT NULL,
  checkpoint TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  phase TEXT NOT NULL DEFAULT 'idle' CHECK (phase IN ('idle', 'scanning', 'verifying')),
  continuation TEXT,
  completed_at INTEGER,
  completed_count INTEGER,
  CHECK ((phase = 'scanning') = (continuation IS NOT NULL)),
  CHECK ((completed_at IS NULL) = (completed_count IS NULL))
) STRICT;

INSERT INTO photo_catalogs (connection_id, collection_id)
  SELECT id, collection_id FROM photo_connections WHERE collection_id IS NOT NULL;

CREATE TABLE photo_scan_pages (
  catalog_id INTEGER NOT NULL REFERENCES photo_catalogs(id) ON DELETE CASCADE,
  page_key TEXT NOT NULL,
  photo_keys TEXT NOT NULL CHECK (json_valid(photo_keys)),
  PRIMARY KEY (catalog_id, page_key)
) STRICT, WITHOUT ROWID;

CREATE TABLE photos (
  photo_key INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
  source_id TEXT NOT NULL REFERENCES photo_sources(id) ON DELETE CASCADE,
  remote_id TEXT NOT NULL,
  remote_version TEXT,
  name TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  capture_source TEXT CHECK (capture_source IN ('provider', 'filename')),
  width INTEGER,
  height INTEGER,
  original TEXT NOT NULL CHECK (json_valid(original)),
  correction TEXT CHECK (correction IS NULL OR json_valid(correction)),
  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 1,
  CHECK ((captured_at = '') = (capture_source IS NULL)),
  CHECK (needs_review = 0 OR correction IS NOT NULL),
  UNIQUE (source_id, remote_id)
) STRICT;

CREATE INDEX photos_by_date ON photos(source_id, captured_at, id);
CREATE INDEX photos_to_review ON photos(source_id, captured_at, id) WHERE needs_review = 1;

CREATE TABLE catalog_photos (
  catalog_id INTEGER NOT NULL REFERENCES photo_catalogs(id) ON DELETE CASCADE,
  photo_key INTEGER NOT NULL REFERENCES photos(photo_key) ON DELETE CASCADE,
  pending INTEGER NOT NULL DEFAULT 0 CHECK (pending IN (0, 1)),
  PRIMARY KEY (catalog_id, photo_key)
) STRICT, WITHOUT ROWID;

CREATE INDEX catalog_photo_lookup ON catalog_photos(photo_key);
CREATE INDEX catalog_pending ON catalog_photos(catalog_id) WHERE pending = 1;

CREATE VIEW library_photos AS
  SELECT p.*, s.account_id, s.provider, s.connection_id, s.collection_id, c.id AS catalog_id,
         CASE WHEN p.correction IS NULL OR p.needs_review = 1 THEN p.original
              ELSE json_patch(p.original, p.correction) END AS metadata
  FROM connected_sources s
  JOIN photo_catalogs c ON c.connection_id = s.connection_id AND c.collection_id = s.collection_id
  JOIN photos p ON p.source_id = s.source_id
  -- LIMIT keeps SQLite from flattening this lookup into a full sort across all sources.
  WHERE EXISTS (SELECT 1 FROM catalog_photos m WHERE m.catalog_id = c.id AND m.photo_key = p.photo_key LIMIT 1);

CREATE TABLE photo_group_requests (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  group_id TEXT NOT NULL UNIQUE,
  PRIMARY KEY (account_id, request_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE photo_groups (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  mutation TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE INDEX photo_groups_owner ON photo_groups(account_id, id);

CREATE TABLE photo_group_members (
  group_id TEXT NOT NULL REFERENCES photo_groups(id) ON DELETE CASCADE,
  photo_id TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, photo_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX photo_group_photos ON photo_group_members(photo_id);
