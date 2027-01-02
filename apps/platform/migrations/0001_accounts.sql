CREATE TABLE accounts (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 43 AND id NOT GLOB '*[^a-zA-Z0-9_-]*'),
  display_name TEXT NOT NULL CHECK (display_name = trim(display_name) AND length(display_name) BETWEEN 1 AND 64),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE passkeys (
  credential_id TEXT PRIMARY KEY NOT NULL CHECK (length(credential_id) BETWEEN 1 AND 1364 AND credential_id NOT GLOB '*[^a-zA-Z0-9_-]*'),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  public_key BLOB NOT NULL CHECK (length(public_key) BETWEEN 1 AND 4096),
  counter INTEGER NOT NULL CHECK (counter BETWEEN 0 AND 4294967295),
  name TEXT NOT NULL CHECK (name = trim(name) AND length(name) BETWEEN 1 AND 64),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_used_at INTEGER CHECK (last_used_at >= created_at)
) STRICT;

CREATE INDEX passkeys_account ON passkeys(account_id);

CREATE TABLE sessions (
  token_hash BLOB PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
  credential_id TEXT NOT NULL REFERENCES passkeys(credential_id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at)
) STRICT;

CREATE INDEX sessions_passkey ON sessions(credential_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE invitations (
  token_hash BLOB PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
  expires_at INTEGER NOT NULL CHECK (expires_at > 0)
) STRICT;

CREATE INDEX invitations_expiry ON invitations(expires_at);

CREATE TABLE auth_challenges (
  token_hash BLOB PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
  challenge TEXT NOT NULL CHECK (length(challenge) = 43),
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login', 'reauthenticate', 'add')),
  invitation_hash BLOB REFERENCES invitations(token_hash) ON DELETE CASCADE,
  pending_user_handle TEXT CHECK (length(pending_user_handle) = 43),
  display_name TEXT CHECK (display_name = trim(display_name) AND length(display_name) BETWEEN 1 AND 64),
  session_hash BLOB REFERENCES sessions(token_hash) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL CHECK (expires_at > 0),
  CHECK ((purpose = 'register') = (invitation_hash IS NOT NULL)),
  CHECK ((purpose = 'register') = (pending_user_handle IS NOT NULL)),
  CHECK ((purpose = 'register') = (display_name IS NOT NULL)),
  CHECK ((purpose IN ('reauthenticate', 'add')) = (session_hash IS NOT NULL))
) STRICT;

CREATE INDEX auth_challenges_invitation ON auth_challenges(invitation_hash) WHERE invitation_hash IS NOT NULL;
CREATE INDEX auth_challenges_session ON auth_challenges(session_hash) WHERE session_hash IS NOT NULL;
CREATE INDEX auth_challenges_expiry ON auth_challenges(expires_at);
