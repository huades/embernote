const createFields = new Set(['ciphertext', 'iv', 'salt', 'ttl', 'views', 'seconds', 'token']);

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
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  const size = Math.floor((value.length * 3) / 4);
  if (size < min || size > max || value.length % 4 === 1) return false;
  // Require canonical, unpadded base64url, including zero unused bits.
  return value.length % 4 === 0 || (value.length % 4 === 2 ? /[AQgw]$/ : /[AEIMQUYcgkosw048]$/).test(value);
}

function validNote(data) {
  return (
    Object.keys(data).every((key) => createFields.has(key)) &&
    validBytes(data.ciphertext, 17, 16 * 1024 + 16) &&
    validBytes(data.iv, 12) &&
    (data.salt === null || validBytes(data.salt, 16)) &&
    [600, 3600, 86400, 604800].includes(data.ttl) &&
    [1, 3, 5].includes(data.views) &&
    [10, 30, 60, 300].includes(data.seconds) &&
    (data.token === undefined || (typeof data.token === 'string' && data.token.length <= 2048))
  );
}

async function readJson(request, limit) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw json({ error: 'content_type' }, 415);
  }
  if (!request.body) throw json({ error: 'invalid' }, 400);
  // Count bytes even for streamed requests without Content-Length.
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.byteLength > limit) {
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

async function createNote(env, data, hostname) {
  if (!validNote(data)) return json({ error: 'invalid' }, 400);
  if (env.TURNSTILE_SECRET_KEY && !(await verifyToken(data.token, env.TURNSTILE_SECRET_KEY, hostname))) {
    return json({ error: 'turnstile' }, 403);
  }
  const id = encode(crypto.getRandomValues(new Uint8Array(16)));
  const expires = Math.floor(Date.now() / 1000) + data.ttl;
  if (env.NOTES) {
    const { ciphertext, iv, salt, seconds, views } = data;
    await env.NOTES.getByName(id).create({
      ciphertext,
      iv,
      salt,
      seconds,
      remaining: views,
      expiresAt: expires * 1000,
    });
    return json({ id, expiresAt: expires * 1000 }, 201);
  }
  await initialize(env.DB);
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM notes WHERE id IN (
      SELECT id FROM notes WHERE expires_at <= unixepoch() ORDER BY expires_at LIMIT 100
    )`),
    env.DB.prepare(
      `INSERT INTO notes (id, ciphertext, iv, salt, seconds, remaining, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, data.ciphertext, data.iv, data.salt, data.seconds, data.views, expires),
  ]);
  return json({ id, expiresAt: expires * 1000 }, 201);
}

async function openNote(env, id) {
  if (!validBytes(id, 16)) return json({ error: 'gone' }, 404);
  if (env.NOTES) {
    const result = await env.NOTES.getByName(id).claim();
    return result ? json(result) : json({ error: 'gone' }, 404);
  }
  const db = env.DB;
  await initialize(db);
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
    const open = /^\/api\/notes\/([^/]+)\/open$/.exec(path);
    if (!config && !open && path !== '/api/notes') return json({ error: 'gone' }, 404);
    const method = config ? 'GET' : 'POST';
    if (request.method !== method) return json({ error: 'method' }, 405, { Allow: method });
    if (!config && request.headers.get('Origin') !== url.origin) return json({ error: 'origin' }, 403);
    if (!env.NOTES && !env.DB) return json({ error: 'missing_db' }, 503);
    if (open) {
      const body = await readJson(request, 128);
      if (Object.keys(body).length) return json({ error: 'invalid' }, 400);
      return await openNote(env, open[1]);
    }
    // A half-configured Turnstile setup must not silently allow submissions.
    const siteKey = env.TURNSTILE_SITE_KEY || '';
    if (Boolean(siteKey) !== Boolean(env.TURNSTILE_SECRET_KEY)) return json({ error: 'unavailable' }, 503);
    if (config) return json({ siteKey });
    return await createNote(env, await readJson(request, 25 * 1024), url.hostname);
  } catch (error) {
    if (error instanceof Response) return error;
    return json({ error: 'unavailable' }, 503);
  }
}
