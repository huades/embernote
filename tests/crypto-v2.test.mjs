import assert from 'node:assert/strict';
import { hkdfSync } from 'node:crypto';
import test from 'node:test';
import {
  MAX_BYTES,
  MAX_FILES,
  MAX_FILE_BYTES,
  parseFragment,
  seal,
  sealBundle,
  unseal,
  unsealBundle,
} from '../public/crypto.js';

const message = '\uFEFF密信 🔥\n\n  ';
const binary = Uint8Array.of(0, 128, 255, 10, 13);
const attachment = new File([binary], '示例 🗝️.bin', { type: 'application/octet-stream' });

test('the 22-character secret yields separate lookup and encryption values', async () => {
  const { fragment, id, ...packet } = await sealBundle(message);
  assert.match(fragment, /^[\w-]{21}[AQgw]$/);
  assert.deepEqual(Object.keys(packet).sort(), ['ciphertext', 'iv', 'salt']);
  const secret = Buffer.from(fragment, 'base64url');
  const derive = (label, size) => {
    const bytes = hkdfSync('sha256', secret, Buffer.alloc(32), 'sealed-note:v2:' + label, size);
    return Buffer.from(bytes).toString('base64url');
  };
  const parsed = await parseFragment(fragment);
  assert.deepEqual(parsed, { version: 2, id: derive('id', 16), key: derive('key', 32) });
  assert.equal(id, parsed.id);
  assert.notEqual(id, fragment);
  assert.deepEqual(await unsealBundle(packet, parsed.key), { text: message, files: [] });
  const other = await sealBundle(message);
  assert.notEqual(other.fragment, fragment);
  assert.notEqual(other.id, id);
});

test('legacy calls omit absent additionalData for strict browser Web Crypto implementations', async (t) => {
  for (const method of ['encrypt', 'decrypt']) {
    const original = crypto.subtle[method].bind(crypto.subtle);
    t.mock.method(crypto.subtle, method, (params, ...rest) => {
      assert.equal('additionalData' in params, false);
      return original(params, ...rest);
    });
  }
  const { key, ...packet } = await seal(message);
  assert.equal(await unseal(packet, key), message);
});

test('legacy id.key links stay readable and malformed fragments are rejected', async () => {
  const id = 'A'.repeat(22);
  const { key, ...packet } = await seal(message);
  const parsed = await parseFragment(id + '.' + key);
  assert.deepEqual(parsed, { version: 1, id, key });
  assert.equal(await unseal(packet, parsed.key), message);
  for (const value of [
    null,
    '',
    '#' + id,
    id.slice(1),
    id + '=',
    id + '.',
    id + '.' + key + '\n',
    id + '.' + key.slice(1),
    id + '.' + 'A'.repeat(42) + 'B',
    'A'.repeat(21) + 'B',
    '/'.repeat(22),
  ]) {
    await assert.rejects(parseFragment(value));
  }
});

test('file-only notes preserve names, types, order and bytes, including empty files', async () => {
  const files = [attachment, new File([], '空.txt'), new File(['内容'], '说明.txt', { type: 'text/plain' })];
  const { fragment, ...packet } = await sealBundle('', files, ' 口令 ');
  const { key } = await parseFragment(fragment);
  await assert.rejects(unsealBundle(packet, key));
  await assert.rejects(unsealBundle(packet, key, '口令'));
  const result = await unsealBundle(packet, key, ' 口令 ');
  assert.equal(result.text, '');
  assert.equal(result.files.length, files.length);
  for (const [index, file] of result.files.entries()) {
    assert.ok(file instanceof File);
    assert.equal(file.name, files[index].name);
    assert.equal(file.type, files[index].type);
    assert.deepEqual(await file.arrayBuffer(), await files[index].arrayBuffer());
  }
});

test('eight files totaling 5 MiB and a full 16 KiB message fit without nested base64', async () => {
  const size = MAX_FILE_BYTES / MAX_FILES;
  const files = Array.from(
    { length: MAX_FILES },
    (_, i) => new File([new Uint8Array(size).fill(i)], i + '.bin'),
  );
  const text = '🔥'.repeat(MAX_BYTES / 4);
  const { fragment, ...packet } = await sealBundle(text, files);
  const { key } = await parseFragment(fragment);
  const bytes = Buffer.from(packet.ciphertext, 'base64url');
  assert.ok(bytes.length <= MAX_FILE_BYTES + 65_536 + 16);
  assert.equal(bytes.toString('base64url'), packet.ciphertext);
  const result = await unsealBundle(packet, key);
  assert.equal(result.text, text);
  assert.equal(result.files.length, MAX_FILES);
  for (const [index, file] of result.files.entries()) {
    assert.deepEqual(await file.arrayBuffer(), await files[index].arrayBuffer());
  }
});

test('invalid text, file counts, sizes, names and metadata fail before upload', async () => {
  await assert.rejects(sealBundle('', []), RangeError);
  await assert.rejects(sealBundle('🔥'.repeat(MAX_BYTES / 4) + 'x'), RangeError);
  await assert.rejects(sealBundle('', Array(MAX_FILES + 1).fill(attachment)), RangeError);
  const full = new File([new Uint8Array(MAX_FILE_BYTES)], 'full');
  await assert.rejects(sealBundle('', [full, new File(['x'], 'extra')]), RangeError);
  await assert.rejects(sealBundle('', [new File([], 'x'.repeat(65_536))]), RangeError);
  await assert.rejects(sealBundle('', [new Blob(['no file name'])]), TypeError);
  await assert.rejects(sealBundle(message, attachment), TypeError);
  for (const name of ['', '..', '../note', 'folder\\note', 'note\n.txt']) {
    await assert.rejects(sealBundle('', [new File([], name)]), TypeError);
  }
});

test('the receiver validates authenticated metadata and requires an exact payload size', async () => {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const additionalData = Buffer.from('sealed-note:bundle:v2');
  const base = { name: 'test.bin', size: 0, type: '' };
  for (const metadata of [
    { textSize: 0, files: [{ ...base, name: '../folder/file' }] },
    { textSize: 0, files: [{ ...base, size: 1 }] },
    { textSize: 0, files: Array(MAX_FILES + 1).fill(base) },
    { textSize: -1, files: [] },
  ]) {
    const header = Buffer.from(JSON.stringify(metadata));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(header.length);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const params = { name: 'AES-GCM', iv, additionalData };
    const encrypted = await crypto.subtle.encrypt(params, key, Buffer.concat([length, header]));
    const packet = {
      iv: Buffer.from(iv).toString('base64url'),
      salt: null,
      ciphertext: Buffer.from(encrypted).toString('base64url'),
    };
    await assert.rejects(unsealBundle(packet, Buffer.from(raw).toString('base64url')), {
      name: /^(TypeError|RangeError)$/,
    });
  }
});

test('wrong keys, mixed versions and modified ciphertext fail authentication', async () => {
  const { fragment, ...packet } = await sealBundle(message, [attachment]);
  const { key } = await parseFragment(fragment);
  const legacy = await seal(message);
  await assert.rejects(unsealBundle(packet, legacy.key));
  await assert.rejects(unsealBundle(legacy, legacy.key));
  await assert.rejects(unseal(packet, key));
  const bytes = Buffer.from(packet.ciphertext, 'base64url');
  bytes[bytes.length - 17] ^= 1;
  await assert.rejects(unsealBundle({ ...packet, ciphertext: bytes.toString('base64url') }, key));
});

test('the fallback base64 codec handles multi-chunk attachments', async () => {
  const from = Uint8Array.fromBase64;
  const to = Uint8Array.prototype.toBase64;
  try {
    Uint8Array.fromBase64 = Uint8Array.prototype.toBase64 = undefined;
    const content = new Uint8Array(200_001).fill(255);
    const { fragment, ...packet } = await sealBundle(message, [new File([content], 'large')]);
    const { key } = await parseFragment(fragment);
    const { files } = await unsealBundle(packet, key);
    assert.deepEqual(new Uint8Array(await files[0].arrayBuffer()), content);
  } finally {
    Uint8Array.fromBase64 = from;
    Uint8Array.prototype.toBase64 = to;
  }
});
