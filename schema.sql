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
