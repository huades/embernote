import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NoteStore } from '../cloudflare/note.mjs';
import { onRequest } from '../functions/api/[[path]].js';
import { seal, unseal } from '../public/crypto.js';

// Model storage and alarm state only. The Workers runtime provides input gates
// and atomic commits, which are outside the scope of this in-memory double.
class Storage {
  data = new Map();
  alarmAt = null;

  async get(key) {
    return structuredClone(this.data.get(key));
  }

  async put(key, value) {
    this.data.set(key, structuredClone(value));
  }

  async setAlarm(time) {
    this.alarmAt = Number(time);
  }

  async deleteAll() {
    this.data.clear();
    this.alarmAt = null;
  }

  async fireAlarm() {
    this.alarmAt = null;
    await new NoteStore(this).alarm();
  }
}

function fixture(t) {
  const storage = new Storage();
  const start = 1_800_000_000_000;
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const payload = { ciphertext: 'encrypted', iv: 'nonce', salt: 'salt', seconds: 30 };
  const note = { ...payload, remaining: 3, expiresAt: start + 600_000 };
  return { storage, note, payload, setTime: (ms) => (now = ms) };
}

function assertCleared(storage) {
  assert.equal(storage.data.size, 0);
  assert.equal(storage.alarmAt, null);
}

test('a large bundle survives an intermediate view and is removed in full on the last one', async (t) => {
  const { storage, note } = fixture(t);
  const ciphertext = 'abc_DEF0'.repeat(880000);
  await new NoteStore(storage).create({ ...note, ciphertext, remaining: 2 });
  assert.ok(storage.data.size > 2);
  assert.equal(storage.data.get('note').ciphertext, undefined);
  const first = await new NoteStore(storage).claim();
  assert.equal(first.ciphertext, ciphertext);
  assert.equal(first.remaining, 1);
  assert.equal(storage.data.get('note').ciphertext, undefined);
  assert.equal((await new NoteStore(storage).claim()).ciphertext, ciphertext);
  assertCleared(storage);
});

test('alarms erase every attachment chunk even if no one opens the note', async (t) => {
  const { storage, note, setTime } = fixture(t);
  await new NoteStore(storage).create({ ...note, ciphertext: 'a'.repeat(1524288) });
  assert.ok(storage.data.size > 2);
  setTime(note.expiresAt);
  await storage.fireAlarm();
  assertCleared(storage);
});

test('a duplicate create cannot overwrite the note, its view count or its alarm', async (t) => {
  const { storage, note, payload } = fixture(t);
  await new NoteStore(storage).create(note);
  const fresh = new NoteStore(storage);
  await assert.rejects(
    fresh.create({ ...note, ciphertext: 'other', remaining: 1, expiresAt: note.expiresAt + 1000 }),
  );
  assert.equal(storage.alarmAt, note.expiresAt);
  assert.deepEqual(await fresh.claim(), { ...payload, remaining: 2 });
});

test('remaining views survive object restarts and the final claim clears the object', async (t) => {
  const { storage, note, payload } = fixture(t);
  await new NoteStore(storage).create(note);
  for (const remaining of [2, 1, 0]) {
    assert.equal(storage.alarmAt, note.expiresAt);
    assert.deepEqual(await new NoteStore(storage).claim(), { ...payload, remaining });
  }
  assertCleared(storage);
  assert.equal(await new NoteStore(storage).claim(), null);
});

test('an early alarm reschedules cleanup, and a due alarm clears all remaining views', async (t) => {
  const { storage, note, setTime } = fixture(t);
  await new NoteStore(storage).create(note);
  setTime(note.expiresAt - 1);
  await storage.fireAlarm();
  assert.equal(storage.alarmAt, note.expiresAt);
  assert.equal((await new NoteStore(storage).claim()).remaining, 2);
  setTime(note.expiresAt);
  await storage.fireAlarm();
  assertCleared(storage);
  await storage.fireAlarm(); // An alarm retry must also be safe.
  assertCleared(storage);
  assert.equal(await new NoteStore(storage).claim(), null);
});

test('the expiry boundary blocks access even when alarm delivery is delayed', async (t) => {
  const { storage, note, setTime } = fixture(t);
  await new NoteStore(storage).create(note);
  setTime(note.expiresAt);
  assert.equal(await new NoteStore(storage).claim(), null);
  assertCleared(storage);
});

function workerApi() {
  const objects = new Map();
  const NOTES = {
    getByName(id) {
      if (!objects.has(id)) objects.set(id, new Storage());
      return new NoteStore(objects.get(id));
    },
  };
  const origin = 'https://notes.example';
  async function call(path, data) {
    const request = new Request(origin + path, {
      method: data ? 'POST' : 'GET',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const response = await onRequest({ request, env: { NOTES } });
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    return { status: response.status, body: await response.json() };
  }
  const create = (data) => call('/api/notes', { ttl: 600, views: 1, seconds: 60, ...data });
  const open = (id) => call(`/api/notes/${id}/open`, {});
  return { objects, call, create, open };
}

test('the Worker API stores separately addressed notes without a D1 binding', async () => {
  const { objects, call, create, open } = workerApi();
  assert.deepEqual(await call('/api/config'), { status: 200, body: { siteKey: '' } });
  const { key, ...encrypted } = await seal('密信 🔥');
  const start = Date.now();
  const first = await create(encrypted);
  assert.equal(first.status, 201);
  const { id, expiresAt } = first.body;
  assert.match(id, /^[\w-]{22}$/);
  assert.ok(expiresAt > start + 599_000 && expiresAt <= Date.now() + 600_000);
  assert.equal(objects.get(id).alarmAt, expiresAt);
  const second = await create({ ...encrypted, views: 3 });
  assert.notEqual(second.body.id, id);
  assert.equal(objects.size, 2);
  const result = await open(id);
  assert.deepEqual(result, { status: 200, body: { ...encrypted, seconds: 60, remaining: 0 } });
  assert.equal(await unseal(result.body, key), '密信 🔥');
  assertCleared(objects.get(id));
  assert.deepEqual(await open(id), { status: 404, body: { error: 'gone' } });
  assert.equal((await open(second.body.id)).body.remaining, 2);
});

test('failed Worker storage cleanup does not return ciphertext or internal errors', async () => {
  const { objects, create, open } = workerApi();
  const { key, ...encrypted } = await seal('密信');
  const {
    body: { id },
  } = await create(encrypted);
  objects.get(id).deleteAll = async () => {
    throw new Error('internal details');
  };
  assert.deepEqual(await open(id), { status: 503, body: { error: 'unavailable' } });
});
