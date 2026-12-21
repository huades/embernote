// These statements also appear in schema.sql. Only add tables and indexes on
// an upgrade so previously issued short links keep their identity and budget.
const initialized = new WeakSet();
async function initialize(db) {
  if (initialized.has(db)) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY NOT NULL,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      salt TEXT,
      seconds INTEGER NOT NULL CHECK (seconds IN (10, 30, 60, 300)),
      remaining INTEGER NOT NULL CHECK (remaining BETWEEN 0 AND 5),
      expires_at INTEGER NOT NULL
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS notes_expiry ON notes (expires_at)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS notes_v2 (
      id TEXT PRIMARY KEY NOT NULL,
      iv TEXT NOT NULL,
      salt TEXT,
      seconds INTEGER NOT NULL CHECK (seconds BETWEEN 1 AND 3600),
      remaining INTEGER NOT NULL CHECK (remaining BETWEEN 0 AND 100),
      expires_at INTEGER NOT NULL,
      encoded_length INTEGER NOT NULL
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS notes_v2_expiry ON notes_v2 (expires_at)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS note_parts (
      note_id TEXT NOT NULL REFERENCES notes_v2(id) ON DELETE CASCADE,
      part INTEGER NOT NULL,
      content TEXT NOT NULL,
      PRIMARY KEY (note_id, part)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS note_revocations (
      note_id TEXT PRIMARY KEY NOT NULL REFERENCES notes_v2(id) ON DELETE CASCADE,
      revoke_hash TEXT NOT NULL,
      views INTEGER NOT NULL CHECK (views BETWEEN 1 AND 100)
    ) WITHOUT ROWID`),
  ]);
  initialized.add(db);
}

// D1's binding expands each BLOB to a JSON array of numbers. For the D1 hop
// only, use native hex conversion to avoid millions of JS numbers per file.
// SQLite stores the raw bytes. Bound values and returned rows stay < 2 MB.
const nativeHex = !!(Uint8Array.prototype.toHex && Uint8Array.prototype.setFromHex);
const binaryPartSize = 896 * 1024;
const textPartSize = 1024 * 1024;

function insertBundle(db, id, { ciphertext, iv, salt, seconds, remaining, revokeHash }, expires) {
  const statements = [
    db
      .prepare(
        `INSERT INTO notes_v2 (id, iv, salt, seconds, remaining, expires_at, encoded_length)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, iv, salt, seconds, remaining, expires, ciphertext.length),
  ];
  const binary = ciphertext instanceof Uint8Array;
  if (binary) {
    statements.push(
      db
        .prepare('INSERT INTO note_revocations (note_id, revoke_hash, views) VALUES (?, ?, ?)')
        .bind(id, revokeHash, remaining),
    );
  }
  const useHex = binary && nativeHex;
  const value = useHex ? 'unhex(?)' : '?';
  const part = db.prepare(`INSERT INTO note_parts (note_id, part, content) VALUES (?, ?, ${value})`);
  const size = binary ? binaryPartSize : textPartSize;
  for (let offset = 0; offset < ciphertext.length; offset += size) {
    const content = useHex
      ? ciphertext.subarray(offset, offset + size).toHex()
      : ciphertext.slice(offset, offset + size);
    statements.push(part.bind(id, offset / size, content));
  }
  return statements;
}

export async function create(db, version, id, note) {
  await initialize(db);
  const { ciphertext, iv, salt, seconds, remaining, expiresAt } = note;
  const expires = Math.floor(expiresAt / 1000);
  const inserts =
    version === 1
      ? [
          db
            .prepare(
              `INSERT INTO notes (id, ciphertext, iv, salt, seconds, remaining, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(id, ciphertext, iv, salt, seconds, remaining, expires),
        ]
      : insertBundle(db, id, note, expires);
  // D1 batches are transactions. Bound cascading cleanup to two bundles.
  await db.batch([
    db.prepare(`DELETE FROM notes WHERE id IN (
      SELECT id FROM notes WHERE expires_at <= unixepoch() ORDER BY expires_at LIMIT 100
    )`),
    db.prepare(`DELETE FROM notes_v2 WHERE id IN (
      SELECT id FROM notes_v2 WHERE expires_at <= unixepoch() ORDER BY expires_at LIMIT 2
    )`),
    ...inserts,
  ]);
}

function restoreParts(parts, length) {
  if (!parts.length || parts.some(({ part, binary }, i) => part !== i || binary !== parts[0].binary)) {
    throw new Error('Incomplete note');
  }
  if (!parts[0].binary) {
    const ciphertext = parts.map((row) => row.content).join('');
    if (ciphertext.length !== length) throw new Error('Incomplete note');
    return ciphertext;
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const { content } of parts) {
    if (nativeHex) {
      const { read, written } = bytes.subarray(offset).setFromHex(content);
      if (read !== content.length) throw new Error('Incomplete note');
      offset += written;
    } else {
      bytes.set(content, offset);
      offset += content.length;
    }
  }
  if (offset !== length) throw new Error('Incomplete note');
  return bytes;
}

export async function claim(db, version, id) {
  await initialize(db);
  if (version === 1) {
    const [claim] = await db.batch([
      db
        .prepare(
          `UPDATE notes SET remaining = remaining - 1
        WHERE id = ? AND remaining > 0 AND expires_at > unixepoch()
        RETURNING ciphertext, iv, salt, seconds, remaining`,
        )
        .bind(id),
      db.prepare('DELETE FROM notes WHERE id = ? AND (remaining = 0 OR expires_at <= unixepoch())').bind(id),
    ]);
    return claim.results[0] ?? null;
  }

  // Guard both the read and decrement. A JSON-only client cannot consume a
  // binary note, even if it knows the lookup ID. No digest leaves the database.
  const eligible = `id = ? AND remaining > 0 AND expires_at > unixepoch()
    AND (? = 3 OR NOT EXISTS (SELECT 1 FROM note_revocations WHERE note_id = id))`;
  const encoded = nativeHex
    ? "CASE WHEN typeof(content) = 'blob' THEN hex(content) ELSE content END"
    : 'content';
  const [parts, claim] = await db.batch([
    db
      .prepare(
        `SELECT part, typeof(content) = 'blob' AS binary, ${encoded} AS content
      FROM note_parts JOIN notes_v2 ON note_id = id WHERE ${eligible} ORDER BY part`,
      )
      .bind(id, version),
    db
      .prepare(
        `UPDATE notes_v2 SET remaining = remaining - 1 WHERE ${eligible}
      RETURNING iv, salt, seconds, remaining, encoded_length`,
      )
      .bind(id, version),
    db.prepare('DELETE FROM notes_v2 WHERE id = ? AND (remaining = 0 OR expires_at <= unixepoch())').bind(id),
  ]);
  if (!claim.results.length) return null;
  const { encoded_length, ...payload } = claim.results[0];
  return { ...payload, ciphertext: restoreParts(parts.results, encoded_length) };
}

export async function status(db, id, revokeHash) {
  await initialize(db);
  // Reading status never touches note_parts or creates a receipt record.
  const [state] = await db.batch([
    db
      .prepare(
        `SELECT remaining, views, expires_at * 1000 AS expiresAt
      FROM notes_v2 JOIN note_revocations ON note_id = id
      WHERE id = ? AND revoke_hash = ? AND remaining > 0 AND expires_at > unixepoch()`,
      )
      .bind(id, revokeHash),
  ]);
  return state.results.length ? { ...state.results[0] } : null;
}

export async function revoke(db, id, revokeHash) {
  await initialize(db);
  // The digest check and cascading deletion are one operation. Wrong tokens
  // are indistinguishable from expired, consumed or never-created messages.
  const [result] = await db.batch([
    db
      .prepare(
        `DELETE FROM notes_v2 WHERE id = ? AND expires_at > unixepoch()
      AND EXISTS (SELECT 1 FROM note_revocations WHERE note_id = id AND revoke_hash = ?)
      RETURNING id`,
      )
      .bind(id, revokeHash),
    db.prepare('DELETE FROM notes_v2 WHERE id = ? AND expires_at <= unixepoch()').bind(id),
  ]);
  return result.results.length > 0;
}
