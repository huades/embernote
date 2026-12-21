CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  salt TEXT,
  seconds INTEGER NOT NULL CHECK (seconds IN (10, 30, 60, 300)),
  remaining INTEGER NOT NULL CHECK (remaining BETWEEN 0 AND 5),
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS notes_expiry ON notes (expires_at);

CREATE TABLE IF NOT EXISTS notes_v2 (
  id TEXT PRIMARY KEY NOT NULL,
  iv TEXT NOT NULL,
  salt TEXT,
  seconds INTEGER NOT NULL CHECK (seconds BETWEEN 1 AND 3600),
  remaining INTEGER NOT NULL CHECK (remaining BETWEEN 0 AND 100),
  expires_at INTEGER NOT NULL,
  encoded_length INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS notes_v2_expiry ON notes_v2 (expires_at);

CREATE TABLE IF NOT EXISTS note_parts (
  note_id TEXT NOT NULL REFERENCES notes_v2(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (note_id, part)
);

-- Short links share a primary key across formats. SQLite's TEXT affinity
-- preserves bound BLOBs, so existing v2 parts need no migration. The presence
-- of a revocation digest identifies v3. No management secret is stored.
CREATE TABLE IF NOT EXISTS note_revocations (
  note_id TEXT PRIMARY KEY NOT NULL REFERENCES notes_v2(id) ON DELETE CASCADE,
  revoke_hash TEXT NOT NULL,
  views INTEGER NOT NULL CHECK (views BETWEEN 1 AND 100)
) WITHOUT ROWID;
