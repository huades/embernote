import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequest } from '../functions/api/[[path]].js';
import { parseFragment, parseManager, sealBinary, sealBundle, unsealBundle } from '../public/crypto.js';
import { BINARY, MAX_CIPHER_BYTES, META_HEADER } from '../public/protocol.js';
import { localDatabase } from '../scripts/database.mjs';

const origin = 'https://notes.example';
const path = '/api/v3/notes';
const settings = { ttl: 86400, seconds: 10, views: 1 };

function upload({ ciphertext, metadata }, overrides = {}, headers = {}) {
  return new Request(origin + path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': BINARY,
      [META_HEADER]: JSON.stringify({ ...metadata, ...settings, ...overrides }),
      ...headers,
    },
    body: ciphertext,
  });
}

function setup(t) {
  const { DB, sql } = localDatabase();
  t.after(() => sql.close());
  const env = { DB };
  async function call(request) {
    const response = await onRequest({ request, env });
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    return response;
  }
  const post = (url, data) =>
    call(
      new Request(origin + url, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    );
  return {
    call,
    env,
    sql,
    post,
    open: (id) => post(path + '/' + id + '/open', {}),
    status: (id, secret) => post(path + '/' + id + '/status', { secret }),
    revoke: (id, secret) => post(path + '/' + id + '/revoke', { secret }),
  };
}

async function fails(response, status, error) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error });
}

test('v3 binary upload, password retry and sender revocation keep the two capabilities separate', async (t) => {
  const { call, open, revoke } = setup(t);
  const file = new File([Uint8Array.of(0, 255, 128, 17)], '行程.bin');
  const note = await sealBinary('附件 🔥', [file], '另行发送');
  const { id, secret } = parseManager(note.manager);
  const reader = await parseFragment(note.recipient);
  assert.equal(reader.id, id);
  await assert.rejects(parseFragment(note.manager));
  assert.throws(() => parseManager(note.recipient));
  const request = upload(note, { views: 2 });
  const header = request.headers.get(META_HEADER);
  for (const value of [secret, note.recipient, reader.key]) assert.ok(!header.includes(value));
  const created = await call(request);
  assert.equal(created.status, 201);
  const body = await created.json();
  assert.deepEqual(body, { id, expiresAt: body.expiresAt });
  assert.ok(body.expiresAt > Date.now());

  await fails(await revoke(id, note.recipient), 400, 'invalid');
  for (const wrong of [reader.key, note.metadata.revokeHash])
    await fails(await revoke(id, wrong), 404, 'gone');
  const response = await open(id);
  assert.equal(response.headers.get('Content-Type'), BINARY);
  const meta = JSON.parse(response.headers.get(META_HEADER));
  assert.deepEqual(meta, { iv: note.metadata.iv, salt: note.metadata.salt, seconds: 10, remaining: 1 });
  const packet = { ...meta, ciphertext: new Uint8Array(await response.arrayBuffer()) };
  assert.deepEqual(packet.ciphertext, note.ciphertext);
  await assert.rejects(unsealBundle(packet, reader.key, 'wrong'));
  const opened = await unsealBundle(packet, reader.key, '另行发送');
  assert.equal(opened.text, '附件 🔥');
  assert.equal(opened.files[0].name, file.name);
  assert.deepEqual(await opened.files[0].arrayBuffer(), await file.arrayBuffer());
  const revoked = await revoke(id, secret);
  assert.equal(revoked.status, 200);
  assert.deepEqual(await revoked.json(), { revoked: true });
  await fails(await revoke(id, secret), 404, 'gone');
  await fails(await open(id), 404, 'gone');
});

test('one v3 open fetches a v2 short link as JSON and consumes just one view', async (t) => {
  const { post, open } = setup(t);
  const { fragment, ...packet } = await sealBundle('升级前');
  assert.equal((await post('/api/v2/notes', { ...settings, ...packet })).status, 201);
  const { id, key } = await parseFragment(fragment);
  const response = await open(id);
  assert.match(response.headers.get('Content-Type'), /application\/json/);
  assert.equal((await unsealBundle(await response.json(), key)).text, '升级前');
  await fails(await open(id), 404, 'gone');
});

test('only the sender can check an active note, without reading content or writing a receipt', async (t) => {
  const { call, post, sql, open, status } = setup(t);
  const note = await sealBinary('private');
  const { id, secret } = parseManager(note.manager);
  const { expiresAt } = await (await call(upload(note, { views: 2 }))).json();
  const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
  const before = changes();
  await fails(await call(new Request(origin + path + '/' + id + '/status')), 405, 'method');
  await fails(await post('/api/v2/notes/' + id + '/status', { secret }), 404, 'gone');
  for (const wrong of [note.recipient, (await parseFragment(note.recipient)).key, note.metadata.revokeHash]) {
    await fails(await status(id, wrong), 404, 'gone');
  }
  for (let i = 0; i < 2; i++) {
    const response = await status(id, secret);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get(META_HEADER), null);
    assert.deepEqual(await response.json(), { remaining: 2, views: 2, expiresAt });
  }
  assert.equal(changes(), before);
  assert.equal((await open(id)).status, 200);
  assert.deepEqual(await (await status(id, secret)).json(), { remaining: 1, views: 2, expiresAt });
  assert.equal((await open(id)).status, 200);
  await fails(await status(id, secret), 404, 'gone');
});

test('revoked and expired notes return identical sender status errors', async (t) => {
  const { call, sql, revoke, status } = setup(t);
  for (const action of ['revoke', 'expire']) {
    const note = await sealBinary('private');
    const { id, secret } = parseManager(note.manager);
    assert.equal((await call(upload(note))).status, 201);
    if (action === 'revoke') assert.equal((await revoke(id, secret)).status, 200);
    else sql.prepare('UPDATE notes_v2 SET expires_at = unixepoch() WHERE id = ?').run(id);
    await fails(await status(id, secret), 404, 'gone');
  }
});

test('status checks and revocations share the management rate limit', async (t) => {
  const { call, env, revoke, status, open } = setup(t);
  const note = await sealBinary('private');
  const { id, secret } = parseManager(note.manager);
  const keys = new Set();
  env.REVOKE_LIMIT = {
    limit({ key }) {
      const success = !keys.has(key);
      keys.add(key);
      return { success };
    },
  };
  await call(upload(note));
  assert.equal((await status(id, secret)).status, 200);
  await fails(await revoke(id, secret), 429, 'rate_limited');
  assert.equal((await open(id)).status, 200);
});

test('v3 rejects bad metadata, secret fields, compressed or oversized bodies before writing', async (t) => {
  const { call, sql } = setup(t);
  const note = await sealBinary('test');
  const oversized = JSON.stringify({ ...settings, ...note.metadata }).replace('{', '{' + ' '.repeat(3073));
  for (const header of ['', '[', '[]', oversized]) {
    const request = upload(note, {}, { [META_HEADER]: header });
    await fails(await call(request), 400, 'invalid');
    assert.equal(request.bodyUsed, false);
  }
  for (const field of [{ secret: 'private' }, { revokeHash: undefined }, { views: 0 }, { ciphertext: 'x' }]) {
    await fails(await call(upload(note, field)), 400, 'invalid');
  }
  await fails(await call(upload(note, {}, { 'Content-Encoding': 'gzip' })), 415, 'content_type');
  await fails(await call(upload({ ...note, ciphertext: new Uint8Array(16) })), 400, 'invalid');
  await fails(
    await call(upload({ ...note, ciphertext: new Uint8Array(MAX_CIPHER_BYTES + 1) })),
    413,
    'too_large',
  );
  const big = upload(note, {}, { 'Content-Length': String(MAX_CIPHER_BYTES + 1) });
  await fails(await call(big), 413, 'too_large');
  assert.equal(big.bodyUsed, false);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM notes_v2').get().n, 0);
});

test('Turnstile rejection never reads v3 ciphertext', async (t) => {
  const { call, env } = setup(t);
  env.TURNSTILE_SITE_KEY = 'test-site';
  env.TURNSTILE_SECRET_KEY = 'test-secret';
  t.mock.method(globalThis, 'fetch', async () => Response.json({ success: false }));
  const note = await sealBinary('test');
  for (const request of [upload(note), upload(note, { token: 'rejected' })]) {
    await fails(await call(request), 403, 'turnstile');
    assert.equal(request.bodyUsed, false);
  }
});

test('v3 storage errors are reported without internal details', async (t) => {
  const { call, env } = setup(t);
  t.mock.method(env.DB, 'batch', async () => {
    throw new Error('private details');
  });
  await fails(await call(upload(await sealBinary('test'))), 503, 'storage');
});
