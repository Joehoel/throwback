CREATE TABLE photo_sources (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 43),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (length(provider) BETWEEN 1 AND 64),
  external_id TEXT NOT NULL CHECK (length(external_id) BETWEEN 1 AND 512),
  credentials TEXT NOT NULL CHECK (length(credentials) > 40),
  expires_at INTEGER NOT NULL CHECK (expires_at > 0),
  collection_id TEXT CHECK (length(collection_id) BETWEEN 1 AND 512),
  collection_name TEXT CHECK (length(collection_name) BETWEEN 1 AND 512),
  CHECK ((collection_id IS NULL) = (collection_name IS NULL)),
  UNIQUE (account_id, provider)
) STRICT;

CREATE TABLE source_authorizations (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (length(provider) BETWEEN 1 AND 64),
  session_hash BLOB NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  state_hash BLOB UNIQUE NOT NULL CHECK (length(state_hash) = 32),
  verifier TEXT NOT NULL CHECK (length(verifier) > 40),
  claimed INTEGER NOT NULL DEFAULT 0 CHECK (claimed IN (0, 1)),
  expires_at INTEGER NOT NULL CHECK (expires_at > 0),
  PRIMARY KEY (account_id, provider)
) STRICT;

CREATE INDEX source_authorizations_session ON source_authorizations(session_hash);
CREATE INDEX source_authorizations_expiry ON source_authorizations(expires_at);
