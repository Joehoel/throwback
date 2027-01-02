CREATE TABLE oauth_requests (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  browser_hash BLOB UNIQUE NOT NULL CHECK (length(browser_hash) = 32),
  session_hash BLOB REFERENCES sessions(token_hash) ON DELETE CASCADE,
  url TEXT NOT NULL CHECK (length(url) BETWEEN 1 AND 8192),
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX oauth_requests_expiry ON oauth_requests(expires_at);

CREATE INDEX oauth_requests_session ON oauth_requests(session_hash);

CREATE TABLE oauth_connections (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  scopes TEXT NOT NULL CHECK (json_valid(scopes) AND json_type(scopes) = 'array' AND json_array_length(scopes) > 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  grant_id TEXT,
  renewed_at INTEGER,
  last_used_at INTEGER,
  CHECK ((grant_id IS NULL) = (renewed_at IS NULL))
) STRICT;

CREATE INDEX oauth_connections_account ON oauth_connections(account_id, expires_at);
CREATE INDEX oauth_connections_expiry ON oauth_connections(expires_at);
