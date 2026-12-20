const createFields = new Set(['ciphertext', 'iv', 'salt', 'ttl', 'views', 'seconds', 'token']);
const v2Fields = new Set([...createFields, 'id']);
// The encrypted bundle includes files, an envelope with text/metadata and a GCM tag.
const maxBundle = 5 * 1024 * 1024 + 65_536 + 16;
const v2BodyLimit = Math.ceil((maxBundle * 4) / 3) + 4096;
const partSize = 1024 * 1024; // ASCII characters, below D1's 2,000,000-byte row limit.

// Pages can bind a completely empty D1 database. Initialize it on first use.
// The SQL reference in schema.sql is checked against these statements by tests.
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
  ]);
  initialized.add(db);
}

function json(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
      ...headers,
    },
  });
}

function encode(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function validBytes(value, min, max = min) {
  if (typeof value !== 'string') return false;
  const size = Math.floor((value.length * 3) / 4);
  if (size < min || size > max || value.length % 4 === 1) return false;
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return false;
  // Require canonical, unpadded base64url, including zero unused bits.
  return value.length % 4 === 0 || (value.length % 4 === 2 ? /[AQgw]$/ : /[AEIMQUYcgkosw048]$/).test(value);
}

function integerIn(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function validNote(data, v2) {
  const fields = v2 ? v2Fields : createFields;
  const validSettings = v2
    ? validBytes(data.id, 16) &&
      integerIn(data.ttl, 60, 2_592_000) &&
      integerIn(data.views, 1, 100) &&
      integerIn(data.seconds, 1, 3600)
    : [600, 3600, 86400, 604800].includes(data.ttl) &&
      [1, 3, 5].includes(data.views) &&
      [10, 30, 60, 300].includes(data.seconds);
  return (
    validSettings &&
    Object.keys(data).every((key) => fields.has(key)) &&
    validBytes(data.iv, 12) &&
    (data.salt === null || validBytes(data.salt, 16)) &&
    (data.token === undefined || (typeof data.token === 'string' && data.token.length <= 2048)) &&
    validBytes(data.ciphertext, 17, v2 ? maxBundle : 16 * 1024 + 16)
  );
}

async function readJson(request, limit) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw json({ error: 'content_type' }, 415);
  }
  if (!request.body) throw json({ error: 'invalid' }, 400);
  const declared = Number(request.headers.get('Content-Length'));
  if (declared > limit) throw json({ error: 'too_large' }, 413);
  // Bound streamed bodies too. Avoid allocating the whole file limit for a short note.
  const reader = request.body.getReader();
  const bytes = new Uint8Array(Number.isInteger(declared) && declared > 0 ? declared : limit);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.byteLength > bytes.length) {
      await reader.cancel();
      throw json({ error: 'too_large' }, 413);
    }
    bytes.set(value, length);
    length += value.byteLength;
  }
  try {
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // Reject malformed UTF-8 and malformed JSON with the same public error.
  }
  throw json({ error: 'invalid' }, 400);
}

async function verifyToken(token, secret, hostname) {
  if (!token) return false;
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret, response: token }),
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
  });
  if (!response.ok) throw json({ error: 'unavailable' }, 503);
  const result = await response.json();
  return result.success === true && result.hostname === hostname;
}

function insertBundle(db, data, expires) {
  const { id, ciphertext, iv, salt, seconds, views } = data;
  const statements = [
    db
      .prepare(
        `INSERT INTO notes_v2 (id, iv, salt, seconds, remaining, expires_at, encoded_length)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, iv, salt, seconds, views, expires, ciphertext.length),
  ];
  const part = db.prepare('INSERT INTO note_parts (note_id, part, content) VALUES (?, ?, ?)');
  for (let offset = 0; offset < ciphertext.length; offset += partSize) {
    statements.push(part.bind(id, offset / partSize, ciphertext.slice(offset, offset + partSize)));
  }
  return statements;
}

async function createNote(env, data, hostname, v2) {
  if (!validNote(data, v2)) return json({ error: 'invalid' }, 400);
  if (env.TURNSTILE_SECRET_KEY && !(await verifyToken(data.token, env.TURNSTILE_SECRET_KEY, hostname))) {
    return json({ error: 'turnstile' }, 403);
  }
  const id = v2 ? data.id : encode(crypto.getRandomValues(new Uint8Array(16)));
  const expires = Math.floor(Date.now() / 1000) + data.ttl;
  if (env.NOTES) {
    const { ciphertext, iv, salt, seconds, views } = data;
    await env.NOTES.getByName(v2 ? 'v2:' + id : id).create({
      ciphertext,
      iv,
      salt,
      seconds,
      remaining: views,
      expiresAt: expires * 1000,
    });
    return json({ id, expiresAt: expires * 1000 }, 201);
  }
  const db = env.DB;
  await initialize(db);
  const inserts = v2
    ? insertBundle(db, data, expires)
    : [
        db
          .prepare(
            `INSERT INTO notes (id, ciphertext, iv, salt, seconds, remaining, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(id, data.ciphertext, data.iv, data.salt, data.seconds, data.views, expires),
      ];
  // Expired rows are never readable. Bound the cleanup work per request since
  // a v2 deletion can also remove several megabytes of dependent parts.
  await db.batch([
    db.prepare(`DELETE FROM notes WHERE id IN (
      SELECT id FROM notes WHERE expires_at <= unixepoch() ORDER BY expires_at LIMIT 100
    )`),
    db.prepare(`DELETE FROM notes_v2 WHERE id IN (
      SELECT id FROM notes_v2 WHERE expires_at <= unixepoch() ORDER BY expires_at LIMIT 2
    )`),
    ...inserts,
  ]);
  return json({ id, expiresAt: expires * 1000 }, 201);
}

async function openBundle(db, id) {
  // The guarded read, decrement and cascading deletion run in one transaction.
  // Recheck expiry at the write and only disclose parts if UPDATE returned a row.
  const [parts, claim] = await db.batch([
    db
      .prepare(
        `SELECT p.content FROM notes_v2 AS n
      JOIN note_parts AS p ON p.note_id = n.id
      WHERE n.id = ? AND n.remaining > 0 AND n.expires_at > unixepoch()
      ORDER BY p.part`,
      )
      .bind(id),
    db
      .prepare(
        `UPDATE notes_v2 SET remaining = remaining - 1
      WHERE id = ? AND remaining > 0 AND expires_at > unixepoch()
      RETURNING iv, salt, seconds, remaining, encoded_length`,
      )
      .bind(id),
    db.prepare('DELETE FROM notes_v2 WHERE id = ? AND (remaining = 0 OR expires_at <= unixepoch())').bind(id),
  ]);
  if (!claim.results[0]) return json({ error: 'gone' }, 404);
  const { encoded_length, ...payload } = claim.results[0];
  const ciphertext = parts.results.map((part) => part.content).join('');
  if (ciphertext.length !== encoded_length) throw new Error('Incomplete note');
  return json({ ciphertext, ...payload });
}

async function openNote(env, id, v2) {
  if (!validBytes(id, 16)) return json({ error: 'gone' }, 404);
  if (env.NOTES) {
    const result = await env.NOTES.getByName(v2 ? 'v2:' + id : id).claim();
    return result ? json(result) : json({ error: 'gone' }, 404);
  }
  const db = env.DB;
  await initialize(db);
  if (v2) return openBundle(db, id);
  // D1 executes a batch in a single transaction. The final claim and the
  // deletion commit together, even if two readers submit at the same time.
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
  return claim.results[0] ? json(claim.results[0]) : json({ error: 'gone' }, 404);
}

export async function onRequest({ request, env }) {
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, '');
    const config = path === '/api/config';
    const route = /^\/api\/(v2\/)?notes(?:\/([^/]+)\/open)?$/.exec(path);
    if (!config && !route) return json({ error: 'gone' }, 404);
    const v2 = Boolean(route?.[1]);
    const openId = route?.[2];
    const method = config ? 'GET' : 'POST';
    if (request.method !== method) return json({ error: 'method' }, 405, { Allow: method });
    if (!config && request.headers.get('Origin') !== url.origin) return json({ error: 'origin' }, 403);
    if (!env.NOTES && !env.DB) return json({ error: 'missing_db' }, 503);
    if (openId) {
      const body = await readJson(request, 128);
      if (Object.keys(body).length) return json({ error: 'invalid' }, 400);
      return await openNote(env, openId, v2);
    }
    // A half-configured Turnstile setup must not silently allow submissions.
    const siteKey = env.TURNSTILE_SITE_KEY || '';
    if (Boolean(siteKey) !== Boolean(env.TURNSTILE_SECRET_KEY)) return json({ error: 'unavailable' }, 503);
    if (config) return json({ siteKey });
    const data = await readJson(request, v2 ? v2BodyLimit : 25 * 1024);
    return await createNote(env, data, url.hostname, v2);
  } catch (error) {
    if (error instanceof Response) return error;
    return json({ error: 'unavailable' }, 503);
  }
}
