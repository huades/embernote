import assert from 'node:assert/strict';
import test from 'node:test';
import { NoteStore } from '../cloudflare/note.mjs';
import { MAX_CIPHER_BYTES } from '../public/protocol.js';
import { localDatabase } from '../scripts/database.mjs';
import { claimNote, createNote, noteStatus, revokeNote } from '../server/storage.js';

const id = 'A'.repeat(22);
const revokeHash = 'A'.repeat(43);
const wrongHash = 'B'.repeat(42) + 'A';
const legacy = { ciphertext: 'v2', iv: 'nonce', salt: null, seconds: 10 };
const expiresAt = () => Math.floor(Date.now() / 1000) * 1000 + 60_000;
function binary(length = 100) {
  const ciphertext = new Uint8Array(length);
  // Check all byte values and make out-of-order chunks easy to detect.
  for (let i = 0; i < length; i++) ciphertext[i] = i + Math.floor(i / 65536);
  return { ...legacy, ciphertext, remaining: 2, expiresAt: expiresAt(), revokeHash };
}

function pages(t) {
  const { DB, sql } = localDatabase();
  t.after(() => sql.close());
  return {
    env: { DB },
    sql,
    assertEmpty() {
      for (const table of ['notes_v2', 'note_parts', 'note_revocations']) {
        assert.equal(sql.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0);
      }
    },
    assertBinary(expected) {
      const rows = sql.prepare('SELECT typeof(content) AS type, length(content) AS n FROM note_parts').all();
      assert.ok(rows.length > 1);
      assert.ok(rows.every((row) => row.type === 'blob' && row.n < 2_000_000));
      assert.equal(
        rows.reduce((size, row) => size + row.n, 0),
        expected.length,
      );
      assert.equal(sql.prepare('SELECT revoke_hash FROM note_revocations').get().revoke_hash, revokeHash);
    },
  };
}

// Exercise the same per-link storage object with fresh instances for each
// operation. The real Worker serializes calls in SecretNote, outside NoteStore.
function worker() {
  const data = new Map();
  let alarmAt = null;
  const storage = {
    get: (key) => structuredClone(data.get(key)),
    put: (key, value) => data.set(key, structuredClone(value)),
    setAlarm: (time) => {
      alarmAt = time;
    },
    deleteAll: () => {
      data.clear();
      alarmAt = null;
    },
  };
  const NOTES = {
    getByName(name) {
      assert.equal(name, 'v2:' + id);
      return new NoteStore(storage);
    },
  };
  return {
    env: { NOTES },
    data,
    storage,
    assertEmpty() {
      assert.equal(data.size, 0);
      assert.equal(alarmAt, null);
    },
    assertBinary(expected) {
      const note = data.get('note');
      assert.equal(note.revokeHash, revokeHash);
      assert.equal(note.expiresAt, alarmAt);
      const parts = [...data].filter(([key]) => key.startsWith('part:')).map(([, part]) => part);
      assert.ok(parts.length > 1);
      assert.ok(parts.every((part) => part instanceof Uint8Array));
      assert.equal(
        parts.reduce((size, part) => size + part.byteLength, 0),
        expected.length,
      );
    },
  };
}

for (const setup of [pages, worker]) {
  test(
    setup.name + ': new readers claim legacy strings, duplicate short links cannot change formats',
    async (t) => {
      const { env, assertEmpty } = setup(t);
      await createNote(env, 2, id, { ...legacy, expiresAt: expiresAt(), remaining: 1 });
      await assert.rejects(createNote(env, 3, id, binary()));
      assert.equal(await noteStatus(env, id, revokeHash), null);
      assert.equal(await revokeNote(env, id, revokeHash), false);
      assert.deepEqual(await claimNote(env, 3, id), { ...legacy, remaining: 0 });
      assertEmpty();
      await createNote(env, 3, id, binary());
      await assert.rejects(createNote(env, 2, id, { ...legacy, expiresAt: expiresAt(), remaining: 1 }));
      assert.equal(await claimNote(env, 2, id), null);
      assert.equal(await revokeNote(env, id, revokeHash), true);
      assertEmpty();
    },
  );

  test(
    setup.name + ': maximum binary note stays raw and immutable, last claim purges all data',
    async (t) => {
      const { env, assertEmpty, assertBinary } = setup(t);
      const note = binary(MAX_CIPHER_BYTES);
      await createNote(env, 3, id, note);
      assertBinary(note.ciphertext);
      assert.equal(await claimNote(env, 2, id), null);
      assert.equal(await revokeNote(env, id, wrongHash), false);
      assert.equal(await noteStatus(env, id, wrongHash), null);
      for (const remaining of [1, 0]) {
        assert.deepEqual(await noteStatus(env, id, revokeHash), {
          remaining: remaining + 1,
          views: 2,
          expiresAt: note.expiresAt,
        });
        const output = await claimNote(env, 3, id);
        assert.deepEqual(output, { ...legacy, ciphertext: note.ciphertext, remaining });
        if (remaining) assertBinary(note.ciphertext);
      }
      assertEmpty();
      assert.equal(await noteStatus(env, id, revokeHash), null);
      assert.equal(await revokeNote(env, id, revokeHash), false);
      assert.equal(await claimNote(env, 3, id), null);
    },
  );

  test(
    setup.name + ': sender can only revoke future claims, already delivered bytes are unchanged',
    async (t) => {
      const { env, assertEmpty } = setup(t);
      const note = binary(1_700_000);
      await createNote(env, 3, id, note);
      const first = await claimNote(env, 3, id);
      assert.equal(await revokeNote(env, id, revokeHash), true);
      assertEmpty();
      assert.equal(await noteStatus(env, id, revokeHash), null);
      assert.equal(await revokeNote(env, id, revokeHash), false);
      assert.equal(await claimNote(env, 3, id), null);
      assert.deepEqual(first, { ...legacy, ciphertext: note.ciphertext, remaining: 1 });
    },
  );

  test(setup.name + ': expiry wins over a legitimate revocation and removes its verifier', async (t) => {
    const { env, assertEmpty } = setup(t);
    await createNote(env, 3, id, { ...binary(), expiresAt: 1000 });
    assert.equal(await noteStatus(env, id, revokeHash), null);
    assert.equal(await revokeNote(env, id, revokeHash), false);
    assertEmpty();
  });
}

test('Worker checks one-shot attachment status with one metadata read', async (t) => {
  const { env, data, storage } = worker();
  const note = { ...binary(1024 * 1024), remaining: 1 };
  await createNote(env, 3, id, note);
  assert.equal(data.get('note').ciphertext, undefined);
  const get = t.mock.method(storage, 'get');
  assert.deepEqual(await noteStatus(env, id, revokeHash), {
    views: 1,
    remaining: 1,
    expiresAt: note.expiresAt,
  });
  assert.deepEqual(
    get.mock.calls.map((call) => call.arguments),
    [['note']],
  );
});

test('upgrading a previously populated Pages database preserves views and expiry', async (t) => {
  const { env, sql, assertEmpty } = pages(t);
  const expires = expiresAt() / 1000;
  sql.exec('DROP TABLE note_revocations');
  sql.prepare('INSERT INTO notes_v2 VALUES (?, ?, NULL, 10, 2, ?, 2)').run(id, legacy.iv, expires);
  sql.prepare('INSERT INTO note_parts VALUES (?, 0, ?)').run(id, legacy.ciphertext);
  assert.deepEqual(await claimNote(env, 3, id), { ...legacy, remaining: 1 });
  assert.equal(sql.prepare('SELECT expires_at FROM notes_v2').get().expires_at, expires);
  assert.deepEqual(await claimNote(env, 2, id), { ...legacy, remaining: 0 });
  assertEmpty();
});

test('D1 never splits the final view between an overlapping claim and revocation', async (t) => {
  const { env, assertEmpty } = pages(t);
  const read = () => claimNote(env, 3, id);
  const cancel = () => revokeNote(env, id, revokeHash);
  for (const race of [
    [read, cancel, read],
    [cancel, read, cancel],
  ]) {
    await createNote(env, 3, id, { ...binary(), remaining: 1 });
    const results = await Promise.all(race.map((operation) => operation()));
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(await read(), null);
    assertEmpty();
  }
});

test('D1 rolls back failed creation, final consumption and revocation including the verifier', async (t) => {
  const { env, sql, assertEmpty } = pages(t);
  const note = { ...binary(1_700_000), remaining: 1 };
  sql.exec(`CREATE TRIGGER reject_chunk BEFORE INSERT ON note_parts WHEN NEW.part = 1
    BEGIN SELECT RAISE(ABORT,'test rollback'); END`);
  await assert.rejects(createNote(env, 3, id, note));
  assertEmpty();
  sql.exec('DROP TRIGGER reject_chunk');
  await createNote(env, 3, id, note);
  sql.exec(`CREATE TRIGGER reject_delete BEFORE DELETE ON note_revocations
    BEGIN SELECT RAISE(ABORT,'test rollback'); END`);
  await assert.rejects(revokeNote(env, id, revokeHash));
  await assert.rejects(claimNote(env, 3, id));
  sql.exec('DROP TRIGGER reject_delete');
  assert.equal(sql.prepare('SELECT remaining FROM notes_v2').get().remaining, 1);
  assert.equal(await revokeNote(env, id, revokeHash), true);
  assertEmpty();
});
