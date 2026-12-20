import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { onRequest } from '../functions/api/[[path]].js';
import { seal, unseal } from '../public/crypto.js';
import { localDatabase } from '../scripts/database.mjs';

const origin = 'https://notes.example';
const bytes = (length) => Buffer.alloc(length, 255).toString('base64url');
const note = { ciphertext: bytes(17), iv: bytes(12), salt: null, seconds: 30, ttl: 600, views: 1 };
const pathFor = (id) => `/api/notes/${id}/open`;

function setup(t) {
  const { sql, DB } = localDatabase();
  t.after(() => sql.close());
  const env = { DB };
  async function call(path, options) {
    const response = await onRequest({ request: new Request(origin + path, options), env });
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    return { status: response.status, body: await response.json() };
  }
  const post = (path, data, headers) =>
    call(path, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json; charset=utf-8', ...headers },
      body: JSON.stringify(data),
    });
  const create = (fields = {}) => post('/api/notes', { ...note, ...fields });
  const open = (id) => post(pathFor(id), {});
  const count = () => sql.prepare('SELECT COUNT(*) AS n FROM notes').get().n;
  return { env, sql, call, post, create, open, count };
}

test('an empty D1 binding initializes automatically and matches schema.sql', async (t) => {
  const { create, sql, env, call } = setup(t);
  sql.exec('DROP TABLE note_parts; DROP TABLE notes_v2; DROP TABLE notes');
  assert.equal((await create()).status, 201);
  const schema = (db) =>
    db
      .prepare('SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name')
      .all()
      .map(({ sql }) => sql.replace(/\s+/g, ' '));
  const reference = new DatabaseSync(':memory:');
  t.after(() => reference.close());
  reference.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  assert.deepEqual(schema(sql), schema(reference));
  delete env.DB;
  assert.deepEqual(await call('/api/config'), { status: 503, body: { error: 'missing_db' } });
});

test('one successful claim, even with overlapping requests, deletes ciphertext', async (t) => {
  const { call, create, open, count } = setup(t);
  assert.deepEqual(await call('/api/config'), { status: 200, body: { siteKey: '' } });
  const start = Date.now();
  const {
    status,
    body: { id, expiresAt },
  } = await create();
  assert.equal(status, 201);
  assert.match(id, /^[\w-]{22}$/);
  assert.ok(expiresAt > start + 599000 && expiresAt <= Date.now() + 600000);
  assert.equal(count(), 1);
  const attempts = await Promise.all(Array.from({ length: 12 }, () => open(id)));
  const { ciphertext, iv, salt, seconds } = note;
  assert.deepEqual(
    attempts.filter((x) => x.status === 200),
    [{ status: 200, body: { ciphertext, iv, salt, seconds, remaining: 0 } }],
  );
  assert.equal(count(), 0);
  for (const attempt of attempts.filter((x) => x.status !== 200)) {
    assert.deepEqual(attempt, { status: 404, body: { error: 'gone' } });
  }
});

test('encrypted Unicode survives a server round-trip with no key sent to storage', async (t) => {
  const { create, open, sql } = setup(t);
  const text = '密信 🔥\n行尾  ';
  const password = '信封';
  const { key, ...data } = await seal(text, password);
  const {
    body: { id },
  } = await create(data);
  const stored = JSON.stringify(sql.prepare('SELECT * FROM notes WHERE id = ?').get(id));
  for (const secret of [key, password, text]) assert.ok(!stored.includes(secret));
  const claimed = await open(id);
  assert.equal(claimed.status, 200);
  assert.equal(await unseal(claimed.body, key, password), text);
});

test('multiple views, password salt, maximum ciphertext and expiry', async (t) => {
  const { create, open, count } = setup(t);
  const payload = { salt: bytes(16), ciphertext: bytes(16384 + 16), seconds: 300 };
  const {
    body: { id },
  } = await create({ ...payload, views: 3, ttl: 604800, token: 'x'.repeat(2048) });
  for (const remaining of [2, 1, 0]) {
    assert.deepEqual(await open(id), {
      status: 200,
      body: { ...payload, iv: note.iv, remaining },
    });
    assert.equal(count(), remaining > 0 ? 1 : 0);
  }
  assert.equal((await open(id)).status, 404);
});

test('expiry blocks the claim without a cleanup job, and later creates prune old rows', async (t) => {
  const { sql, create, open, count } = setup(t);
  const {
    body: { id },
  } = await create();
  await create({ ttl: 3600, views: 5, seconds: 10 });
  sql.exec('UPDATE notes SET expires_at = unixepoch()');
  assert.deepEqual(await open(id), { status: 404, body: { error: 'gone' } });
  assert.equal(count(), 1);
  assert.equal((await create({ ttl: 86400, seconds: 60 })).status, 201);
  assert.equal(count(), 1);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM notes WHERE expires_at <= unixepoch()').get().n, 0);
});

test('prefetch, cross-origin, non-JSON and malformed requests do not consume a note', async (t) => {
  const { call, post, create, open } = setup(t);
  const {
    body: { id },
  } = await create();
  const path = pathFor(id);
  assert.equal((await call(path)).status, 405);
  assert.equal((await call(path, { method: 'POST' })).status, 403);
  assert.equal((await post(path, {}, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await post(path, {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(path, { unexpected: true })).status, 400);
  assert.equal((await post(path, { text: 'x'.repeat(130) })).status, 413);
  assert.equal((await open('invalid')).status, 404);
  assert.equal((await open(id)).status, 200);
});

test('invalid fields and oversized requests are rejected before writing', async (t) => {
  const { call, create, count } = setup(t);
  for (const fields of [
    { iv: bytes(13) },
    { salt: bytes(15) },
    { salt: 'B'.repeat(22) },
    { ciphertext: 'not+base64url/' },
    { ciphertext: bytes(16) },
    { ciphertext: bytes(16401) },
    { seconds: 0 },
    { views: 2 },
    { ttl: '600' },
    { token: 'x'.repeat(2049) },
    { plaintext: 'private' },
  ]) {
    assert.equal((await create(fields)).status, 400);
  }
  assert.equal((await create({ ciphertext: 'A'.repeat(26 * 1024) })).status, 413);
  for (const body of ['null', '[]', '{', new Uint8Array([0xff])]) {
    const result = await call('/api/notes', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body,
    });
    assert.equal(result.status, 400);
  }
  assert.equal(count(), 0);
});

test('a failed deletion rolls back the claim and does not leak data', async (t) => {
  const { sql, create, open } = setup(t);
  const {
    body: { id },
  } = await create();
  sql.exec("CREATE TRIGGER fail BEFORE DELETE ON notes BEGIN SELECT RAISE(ABORT,'internal details'); END");
  assert.deepEqual(await open(id), { status: 503, body: { error: 'unavailable' } });
  sql.exec('DROP TRIGGER fail');
  assert.equal((await open(id)).status, 200);
});

test('Turnstile fails closed and verifies the expected hostname on creation', async (t) => {
  const { env, call, create, open, count } = setup(t);
  env.TURNSTILE_SITE_KEY = 'test-site';
  assert.equal((await create()).status, 503);
  env.TURNSTILE_SECRET_KEY = 'test-secret';
  assert.deepEqual(await call('/api/config'), { status: 200, body: { siteKey: 'test-site' } });
  assert.equal((await create()).status, 403);
  const token = 'test-response';
  let verdict = { success: false };
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.deepEqual(JSON.parse(init.body), { secret: env.TURNSTILE_SECRET_KEY, response: token });
    return Response.json(verdict);
  });
  assert.equal((await create({ token })).status, 403);
  verdict = { success: true, hostname: 'other.example' };
  assert.equal((await create({ token })).status, 403);
  assert.equal(count(), 0);
  verdict = { success: true, hostname: 'notes.example' };
  const {
    status,
    body: { id },
  } = await create({ token });
  assert.equal(status, 201);
  assert.equal((await open(id)).status, 200);
  assert.equal(mock.mock.callCount(), 3);
});
