-- CovenantEvidenceDesk SQLite identity and authentication foundation.
-- Passwords are never stored; only salted password hashes are persisted.

CREATE TABLE user_credentials (
  user_id TEXT PRIMARY KEY,
  password_algorithm TEXT NOT NULL DEFAULT 'scrypt'
    CHECK (password_algorithm = 'scrypt'),
  password_salt TEXT NOT NULL
    CHECK (length(password_salt) >= 16),
  password_hash TEXT NOT NULL
    CHECK (length(password_hash) >= 32),
  scrypt_cost INTEGER NOT NULL
    CHECK (scrypt_cost >= 16384),
  scrypt_block_size INTEGER NOT NULL
    CHECK (scrypt_block_size >= 1),
  scrypt_parallelism INTEGER NOT NULL
    CHECK (scrypt_parallelism >= 1),
  scrypt_key_length INTEGER NOT NULL
    CHECK (scrypt_key_length >= 32),
  created_at TEXT NOT NULL DEFAULT
    (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT
    (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  password_changed_at TEXT NOT NULL DEFAULT
    (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
) STRICT;

CREATE TABLE user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE
    CHECK (
      length(token_hash) = 64
      AND token_hash NOT GLOB '*[^0-9a-f]*'
    ),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CHECK (expires_at > created_at),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at)
) STRICT;

CREATE INDEX idx_user_sessions_user_expiry
  ON user_sessions(user_id, expires_at);

CREATE INDEX idx_user_sessions_expiry
  ON user_sessions(expires_at);