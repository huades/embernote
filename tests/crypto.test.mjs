import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_BYTES, seal, unseal, validKey } from '../public/crypto.js';

const message = '\uFEFF  密信 🔥\n\n<article> & 🗝️\n';
const password = ' 两把钥匙 🗝️ ';

function checkEncoding(value, size) {
  const bytes = Buffer.from(value, 'base64url');
  assert.equal(bytes.length, size);
  assert.equal(bytes.toString('base64url'), value);
}

test('a note retains Unicode, leading BOM, newlines and surrounding whitespace', async () => {
  const { key, ...note } = await seal(message);
  assert.equal(validKey(key), true);
  checkEncoding(key, 32);
  checkEncoding(note.iv, 12);
  checkEncoding(note.ciphertext, Buffer.byteLength(message) + 16);
  assert.equal(note.salt, null);
  assert.equal(await unseal(JSON.parse(JSON.stringify(note)), key), message);
  await assert.rejects(unseal(note, key, password));
});

test('repeated messages use independent secrets and IVs', async () => {
  const a = await seal(message);
  const b = await seal(message);
  for (const field of ['key', 'iv', 'ciphertext']) assert.notEqual(a[field], b[field]);
  await assert.rejects(unseal(a, b.key));
  await assert.rejects(unseal({ ...a, iv: b.iv }, a.key));
});

test('a protected note requires the password and link, and permits local retries', async () => {
  const { key, ...note } = await seal(message, password);
  checkEncoding(note.salt, 16);
  const other = await seal(message, password);
  assert.notEqual(other.salt, note.salt);
  await assert.rejects(unseal(note, key));
  await assert.rejects(unseal(note, key, password.trim()));
  await assert.rejects(unseal(note, other.key, password));
  await assert.rejects(unseal({ ...note, salt: null }, key));
  assert.equal(await unseal(note, key, password), message);
});

test('message limits count UTF-8 bytes and reject malformed Unicode', async () => {
  const full = '🔥'.repeat(MAX_BYTES / 4);
  const { key, ...note } = await seal(full);
  checkEncoding(note.ciphertext, MAX_BYTES + 16);
  assert.equal(await unseal(note, key), full);
  await assert.rejects(seal(full + '!'), RangeError);
  await assert.rejects(seal(''), RangeError);
  await assert.rejects(seal('\uD800'), TypeError);
  await assert.rejects(seal(message, '\uDFFF'), TypeError);
});

test('only canonical unpadded base64url keys and binary fields are accepted', async () => {
  const { key, ...note } = await seal(message);
  for (const invalid of [null, 0, '', key.slice(1), key + '=', 'A'.repeat(42) + 'B', '/'.repeat(43)]) {
    assert.equal(validKey(invalid), false);
    await assert.rejects(unseal(note, invalid));
  }
  for (const invalid of [
    { iv: '' },
    { salt: '' },
    { ciphertext: 'AA' },
    { ciphertext: 'A'.repeat(22_000) },
  ]) {
    await assert.rejects(unseal({ ...note, ...invalid }, key));
  }
});

test('a changed ciphertext or authentication tag fails before any text is returned', async () => {
  const { key, ...note } = await seal(message);
  const encrypted = Buffer.from(note.ciphertext, 'base64url');
  for (const position of [0, encrypted.length - 1]) {
    const copy = Buffer.from(encrypted);
    copy[position] ^= 1;
    await assert.rejects(unseal({ ...note, ciphertext: copy.toString('base64url') }, key));
  }
});
