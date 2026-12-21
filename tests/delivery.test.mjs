import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BINARY, META_HEADER } from '../public/protocol.js';
import { suggestedTime } from '../public/settings.js';
import {
  claim,
  configuration,
  errorText,
  inspectNote,
  revoke,
  TransferError,
  upload,
} from '../public/transport.js';

const id = 'A'.repeat(22);
const meta = { id, ttl: 86400, seconds: 10, views: 1, iv: 'A'.repeat(16), salt: null };
const bytes = Uint8Array.from({ length: 30 }, (_, i) => 255 - i);
const receipt = { id, expiresAt: Date.now() + 86400000 };
const zh = (text) => text;
const en = (_, text) => text;

test('time recommendations cover CJK, mixed text, words and long unbroken text', () => {
  assert.equal(suggestedTime('一封短信', []), 10);
  assert.equal(suggestedTime('信'.repeat(50), []), 10);
  assert.equal(suggestedTime('信'.repeat(50) + ' word', []), 30);
  assert.equal(suggestedTime('a '.repeat(100), []), 60);
  assert.equal(suggestedTime('文'.repeat(5000), []), 1200);
  assert.ok(suggestedTime('x'.repeat(5000), []) > 10);
  assert.equal(suggestedTime('信'.repeat(55), [], 11), 11);
  assert.equal(suggestedTime('信'.repeat(55), [], 10), 30);
});

test('attachment count and total size affect recommendations without requiring file contents', () => {
  const file = Object.freeze({ size: 1024 * 1024 - 1 });
  assert.equal(suggestedTime('', [file]), 10);
  assert.equal(suggestedTime('', [{ size: file.size + 1 }]), 30);
  assert.equal(suggestedTime('', [{ size: 1 }, { size: 1 }]), 30);
  assert.equal(suggestedTime('字'.repeat(50), [file, { size: 1 }]), 60);
});

// Keep xhr.upload events separate from the final response, including for a
// failed acknowledgement after the browser has transmitted the entire file.
function mockUploads(t) {
  const original = globalThis.XMLHttpRequest;
  t.after(() => {
    if (original) globalThis.XMLHttpRequest = original;
    else delete globalThis.XMLHttpRequest;
  });
  const sent = [];
  globalThis.XMLHttpRequest = class {
    upload = {};
    headers = new Headers();
    open(method, url) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader(name, value) {
      this.headers.set(name, value);
    }
    getResponseHeader(name) {
      return this.responseHeaders.get(name);
    }
    send(body) {
      this.body = body;
      sent.push(this);
    }
    abort() {
      this.aborted = true;
      this.onabort();
      this.onloadend();
    }
    respond(status, data, type = 'application/json', retryAfter = '') {
      this.status = status;
      this.responseHeaders = new Headers({ 'Content-Type': type, 'Retry-After': retryAfter });
      this.responseText = JSON.stringify(data);
      this.onload();
      this.onloadend();
    }
  };
  return sent;
}

test('binary upload reports measured progress and waits for the storage acknowledgement', async (t) => {
  const sent = mockUploads(t);
  const controller = new AbortController();
  const events = [];
  const pending = upload(meta, bytes, (...event) => events.push(event), controller.signal);
  const [xhr] = sent;
  assert.equal(xhr.method, 'POST');
  assert.equal(xhr.url, '/api/v3/notes');
  assert.equal(xhr.headers.get('Content-Type'), BINARY);
  assert.deepEqual(JSON.parse(xhr.headers.get(META_HEADER)), meta);
  assert.deepEqual(xhr.body, bytes);
  xhr.upload.onprogress({ lengthComputable: false, loaded: 5, total: 30 });
  xhr.upload.onprogress({ lengthComputable: true, loaded: 5, total: 0 });
  xhr.upload.onprogress({ lengthComputable: true, loaded: 10, total: 30 });
  xhr.upload.onload();
  assert.deepEqual(events, [
    ['upload', 0],
    ['upload', 33],
    ['confirm', 100],
  ]);
  assert.equal(await Promise.race([pending, Promise.resolve('waiting')]), 'waiting');
  xhr.respond(201, receipt);
  assert.deepEqual(await pending, receipt);
  controller.abort();
  assert.ok(!xhr.aborted);
});

test('upload rejects mismatched receipts, HTML fallbacks, size errors, server failures and 429', async (t) => {
  const sent = mockUploads(t);
  for (const [status, data, type, code] of [
    [201, { ...receipt, id: 'B'.repeat(21) + 'A' }, undefined, 'invalid_response'],
    [201, { id }, undefined, 'invalid_response'],
    [200, {}, 'text/html', 'missing_api'],
    [413, {}, 'text/html', 'too_large'],
    [503, { error: 'storage' }, undefined, 'storage'],
    [429, {}, 'text/html', 'rate_limited'],
  ]) {
    const pending = upload(meta, bytes, () => {}, new AbortController().signal);
    const xhr = sent.at(-1);
    xhr.upload.onload();
    xhr.respond(status, data, type, '24');
    await assert.rejects(pending, { message: code, retryAfter: status === 429 ? 24 : 0 });
  }
});

test('aborts before or during upload, network errors and timeouts never signal success', async (t) => {
  const sent = mockUploads(t);
  const send = (signal) => upload(meta, bytes, () => {}, signal);
  await assert.rejects(send(AbortSignal.abort()), { message: 'cancelled' });
  assert.equal(sent.length, 0);
  const controller = new AbortController();
  const pending = send(controller.signal);
  controller.abort();
  await assert.rejects(pending, { message: 'cancelled' });
  assert.equal(sent[0].aborted, true);
  for (const [event, code] of [
    ['ontimeout', 'timeout'],
    ['onerror', 'network'],
  ]) {
    const result = send(new AbortController().signal);
    sent.at(-1)[event]();
    await assert.rejects(result, { message: code });
  }
});

test('errors distinguish uncertain outcomes from rate limits and hide unexpected server details', () => {
  for (const code of ['network', 'timeout', 'invalid_response']) {
    const error = new TransferError(code);
    assert.match(errorText(error, 'claim', zh), /可能已消耗/);
    assert.match(errorText(error, 'claim', en), /view may have been used/);
    assert.match(errorText(error, 'revoke', zh), /保留管理链接/);
    assert.match(errorText(error, 'upload', zh), /草稿/);
  }
  assert.match(errorText(new TransferError('rate_limited', 24), 'claim', zh), /24 秒/);
  assert.match(errorText(new TransferError('rate_limited'), 'claim', en), /limit reached/i);
  assert.match(errorText(new RangeError(), 'upload', zh), /过大/);
  assert.match(errorText(new DOMException('', 'NotReadableError'), 'upload', zh), /无法读取/);
  assert.doesNotMatch(errorText(new Error('private details'), 'upload', en), /private details/);
});

test('a failed or malformed claim issues exactly one request and never retries a view', async (t) => {
  for (const [respond, code] of [
    [() => Promise.reject(new TypeError()), 'network'],
    [() => Promise.reject(new DOMException('', 'TimeoutError')), 'timeout'],
    [() => Response.json({}), 'invalid_response'],
    [() => new Response(bytes, { headers: { 'Content-Type': BINARY } }), 'invalid_response'],
    [() => new Response('', { status: 429, headers: { 'Retry-After': '60' } }), 'rate_limited'],
  ]) {
    const request = t.mock.method(globalThis, 'fetch', respond);
    await assert.rejects(claim(2, id), { message: code });
    assert.equal(request.mock.callCount(), 1);
    const [url, options] = request.mock.calls[0].arguments;
    assert.equal(url, '/api/v3/notes/' + id + '/open');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    request.mock.restore();
  }
  t.mock.method(globalThis, 'fetch', () => Response.json({}));
  await assert.rejects(configuration(), { message: 'invalid_response' });
});

test('the reader accepts either binary or legacy data without probing or retrying', async (t) => {
  const header = { iv: meta.iv, salt: null, seconds: 5, remaining: 0 };
  const old = { ...header, ciphertext: Buffer.from(bytes).toString('base64url') };
  const replies = [
    () => new Response(bytes, { headers: { 'Content-Type': BINARY, [META_HEADER]: JSON.stringify(header) } }),
    () => Response.json(old),
    () => Response.json(old),
  ];
  const calls = t.mock.method(globalThis, 'fetch', () => replies.shift()());
  assert.deepEqual(await claim(2, id), { ...header, ciphertext: bytes });
  assert.deepEqual(await claim(2, id), old);
  assert.deepEqual(await claim(1, id), old);
  assert.deepEqual(
    calls.mock.calls.map((c) => c.arguments[0]),
    ['/api/v3/notes/' + id + '/open', '/api/v3/notes/' + id + '/open', '/api/notes/' + id + '/open'],
  );
});

test('sender controls send only a private POST and reject inconsistent status data', async (t) => {
  const credentials = { id, secret: 'A'.repeat(43) };
  const state = { remaining: 1, views: 3, expiresAt: receipt.expiresAt };
  const returns = [
    state,
    { ...state, remaining: 4 },
    { ...state, views: 0 },
    { ...state, expiresAt: null },
    { revoked: true },
  ];
  const calls = t.mock.method(globalThis, 'fetch', () => Response.json(returns.shift()));
  assert.deepEqual(await inspectNote(credentials), state);
  for (let i = 0; i < 3; i++) await assert.rejects(inspectNote(credentials), { message: 'invalid_response' });
  assert.deepEqual(await revoke(credentials), { revoked: true });
  assert.equal(calls.mock.callCount(), 5);
  calls.mock.calls.forEach(({ arguments: [path, options] }, i) => {
    assert.equal(path, '/api/v3/notes/' + id + (i < 4 ? '/status' : '/revoke'));
    assert.equal(options.method, 'POST');
    assert.equal(options.cache, 'no-store');
    assert.deepEqual(JSON.parse(options.body), { secret: credentials.secret });
  });
});
