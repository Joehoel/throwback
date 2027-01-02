CREATE TABLE personal_tokens (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))) CHECK (length(id) = 32 AND id NOT GLOB '*[^a-f0-9]*'),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash BLOB UNIQUE NOT NULL CHECK (length(token_hash) = 32),
  name TEXT NOT NULL CHECK (name = trim(name) AND length(name) BETWEEN 1 AND 64),
  scopes TEXT NOT NULL CHECK (json_valid(scopes) AND json_type(scopes) = 'array' AND json_array_length(scopes) BETWEEN 1 AND 5),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at AND expires_at <= created_at + 7776000)
) STRICT;

CREATE INDEX personal_tokens_account ON personal_tokens(account_id, expires_at);

CREATE TABLE token_challenges (
  token_hash BLOB PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
  session_hash BLOB UNIQUE NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  challenge TEXT NOT NULL CHECK (length(challenge) = 43),
  settings TEXT NOT NULL CHECK (json_valid(settings) AND json_type(settings) = 'object'),
  expires_at INTEGER NOT NULL CHECK (expires_at > 0)
) STRICT;

CREATE INDEX token_challenges_expiry ON token_challenges(expires_at);
