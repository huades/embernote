import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequest } from '../functions/api/[[path]].js';
import { parseFragment, sealBundle, unsealBundle } from '../public/crypto.js';
import { localDatabase } from '../scripts/database.mjs';

const origin = 'https://notes.example';
const path = '/api/v2/notes';
const bytes = (size, value = 255) => Buffer.alloc(size, value).toString('base64url');
const maxCiphertext = 5 * 1024 * 1024 + 65_536 + 16;
const id = bytes(16);
const payload = { ciphertext: bytes(17), iv: bytes(12), salt: null, seconds: 1 };
const note = { ...payload, id, ttl: 60, views: 1 };
const gone = { status: 404, body: { error: 'gone' } };

function setup(t) {
  const { DB, sql } = localDatabase();
  t.after(() => sql.close());
  const env = { DB };
  async function call(url, value, headers) {
    const request = new Request(origin + url, {
      method: value ? 'POST' : 'GET',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(value),
    });
    const response = await onRequest({ request, env });
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    return { status: response.status, body: await response.json() };
  }
  const create = (fields) => call(path, { ...note, ...fields });
  const open = (key = id) => call(`${path}/${key}/open`, {});
  const assertEmpty = () => {
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM notes_v2').get().n, 0);
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM note_parts').get().n, 0);
  };
  return { sql, env, call, create, open, assertEmpty };
}

test('v2 and legacy links with the same ID have independent contents and view budgets', async (t) => {
  const { sql, call, create, open, assertEmpty } = setup(t);
  sql.exec('DROP TABLE note_parts; DROP TABLE notes_v2');
  const old = { ...payload, seconds: 30, ttl: 600, views: 1 };
  const { body: legacy } = await call('/api/notes', old);
  const start = Date.now();
  const { status, body } = await create({ id: legacy.id });
  assert.equal(status, 201);
  assert.equal(body.id, legacy.id);
  assert.ok(body.expiresAt > start + 59_000 && body.expiresAt <= Date.now() + 60_000);
  assert.deepEqual(await open(legacy.id), { status: 200, body: { ...payload, remaining: 0 } });
  assert.deepEqual(await open(legacy.id), gone);
  assertEmpty();
  assert.deepEqual(await call(`/api/notes/${legacy.id}/open`, {}), {
    status: 200,
    body: { ...payload, seconds: 30, remaining: 0 },
  });
  assert.equal((await call('/api/notes', { ...old, id })).status, 400);
});

test('a protected multichunk file and its Unicode name survive encryption and ordered reads', async (t) => {
  const { sql, create, open, assertEmpty } = setup(t);
  const data = Buffer.alloc(1_600_000, 217);
  data[0] = 0;
  const file = new File([data], '私密附件.bin', { type: 'application/octet-stream' });
  const text = '密信 🔥';
  const password = '另行发送的口令';
  const { fragment, ...packet } = await sealBundle(text, [file], password);
  const { key } = await parseFragment(fragment);
  assert.equal((await create({ ...packet, views: 2 })).status, 201);
  const stored = JSON.stringify(sql.prepare('SELECT * FROM notes_v2 JOIN note_parts ON id = note_id').all());
  for (const secret of [key, fragment, password, text, file.name]) assert.ok(!stored.includes(secret));
  sql.exec("CREATE TRIGGER immutable BEFORE UPDATE ON note_parts BEGIN SELECT RAISE(ABORT, 'changed'); END");
  for (const remaining of [1, 0]) {
    const { status, body } = await open(packet.id);
    assert.equal(status, 200);
    assert.equal(body.remaining, remaining);
    assert.deepEqual(Object.keys(body).sort(), ['ciphertext', 'iv', 'remaining', 'salt', 'seconds']);
    const decoded = await unsealBundle(body, key, password);
    assert.equal(decoded.text, text);
    assert.equal(decoded.files[0].name, file.name);
    assert.ok(data.equals(Buffer.from(await decoded.files[0].arrayBuffer())));
  }
  assertEmpty();
});

test('v2 maximum ciphertext fits individual D1 rows and oversized inputs fail', async (t) => {
  const { sql, create, open } = setup(t);
  const ciphertext = bytes(maxCiphertext);
  const fields = { ciphertext, ttl: 2_592_000, seconds: 3600, views: 100, token: 'x'.repeat(2048) };
  assert.equal((await create(fields)).status, 201);
  const { n, largest } = sql
    .prepare('SELECT COUNT(*) AS n, MAX(length(content)) AS largest FROM note_parts')
    .get();
  assert.ok(n > 1 && largest < 2_000_000);
  const { body } = await open();
  assert.ok(body.ciphertext === ciphertext);
  assert.equal(body.remaining, 99);
  assert.equal(body.seconds, 3600);
  assert.equal((await create({ ciphertext: bytes(maxCiphertext + 1) })).status, 400);
  assert.equal((await create({ ciphertext: ciphertext + 'A'.repeat(4096) })).status, 413);
});

test('v2 accepts only canonical IDs, encrypted fields and integer settings within range', async (t) => {
  const { call, create, open, assertEmpty } = setup(t);
  for (const fields of [
    { id: undefined },
    { id: bytes(15) },
    { id: 'B'.repeat(22) },
    { id: id + '=' },
    { ttl: 59 },
    { ttl: 2_592_001 },
    { ttl: 61.5 },
    { ttl: '60' },
    { seconds: 0 },
    { seconds: 3601 },
    { seconds: 1.5 },
    { views: 0 },
    { views: 101 },
    { views: 1.1 },
    { views: true },
    { salt: 'invalid' },
    { iv: bytes(13) },
    { ciphertext: bytes(16) },
    { fragment: 'private' },
    { text: 'secret' },
    { files: [] },
    { key: 'unexpected' },
  ]) {
    assert.deepEqual(await create(fields), { status: 400, body: { error: 'invalid' } });
  }
  assert.deepEqual(await open('B'.repeat(22)), gone);
  assert.equal((await call(path, note, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await call(path, note, { 'Content-Type': 'text/plain' })).status, 415);
  assertEmpty();
});

test('v2 respects Turnstile and a preview GET cannot consume a view', async (t) => {
  const { env, call, create, open, assertEmpty } = setup(t);
  env.TURNSTILE_SITE_KEY = 'test-site';
  env.TURNSTILE_SECRET_KEY = 'test-secret';
  assert.deepEqual(await create(), { status: 403, body: { error: 'turnstile' } });
  assertEmpty();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ success: true, hostname: 'notes.example' }));
  assert.equal((await create({ token: 'test-response' })).status, 201);
  assert.equal((await call(`${path}/${id}/open`)).status, 405);
  assert.equal((await call(`${path}/${id}/open`, {}, { Origin: 'null' })).status, 403);
  const results = await Promise.all(Array.from({ length: 12 }, () => open()));
  assert.equal(results.filter((result) => result.status === 200).length, 1);
  assert.equal(results.filter((result) => result.status === 404).length, 11);
  assertEmpty();
});

test('expired views are blocked and both direct and background-on-create cleanup cascade to parts', async (t) => {
  const { sql, create, open, assertEmpty } = setup(t);
  assert.equal((await create({ views: 17 })).status, 201);
  assert.equal((await create({ id: bytes(16, 1) })).status, 201);
  sql.exec('UPDATE notes_v2 SET expires_at = unixepoch()');
  assert.deepEqual(await open(), gone);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM note_parts').get().n, 1);
  assert.equal((await create({ id: bytes(16, 2) })).status, 201);
  assert.equal((await open(bytes(16, 2))).status, 200);
  assertEmpty();
});

test('failed writes or deletes roll back every row without leaking data or consuming a view', async (t) => {
  const { sql, create, open, assertEmpty } = setup(t);
  const failed = { status: 503, body: { error: 'unavailable' } };
  sql.exec(`CREATE TRIGGER fail BEFORE INSERT ON note_parts WHEN NEW.part = 1
    BEGIN SELECT RAISE(ABORT, 'failed second part'); END`);
  assert.deepEqual(await create({ ciphertext: bytes(1_000_000) }), failed);
  assertEmpty();
  sql.exec('DROP TRIGGER fail');
  assert.equal((await create()).status, 201);
  assert.deepEqual(await create({ ciphertext: bytes(22) }), failed);
  sql.exec(
    "CREATE TRIGGER fail BEFORE DELETE ON note_parts BEGIN SELECT RAISE(ABORT, 'internal details'); END",
  );
  assert.deepEqual(await open(), failed);
  sql.exec('DROP TRIGGER fail');
  assert.deepEqual(await open(), { status: 200, body: { ...payload, remaining: 0 } });
  assertEmpty();
});

test('Worker v2 uses its own namespace and forwards only encrypted fields and policy', async (t) => {
  const { env, create, open } = setup(t);
  delete env.DB;
  const keys = [];
  let stored;
  env.NOTES = {
    getByName(name) {
      keys.push(name);
      return {
        async create(value) {
          stored = value;
        },
        async claim() {
          return { ...payload, remaining: 0 };
        },
      };
    },
  };
  const { status, body } = await create({ token: 'discard-me' });
  assert.equal(status, 201);
  assert.deepEqual(stored, { ...payload, remaining: 1, expiresAt: body.expiresAt });
  assert.deepEqual(await open(), { status: 200, body: { ...payload, remaining: 0 } });
  assert.deepEqual(keys, ['v2:' + id, 'v2:' + id]);
});
