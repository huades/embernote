import { BINARY, META_HEADER } from '../public/protocol.js';

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
};

export function json(data, status = 200, extra = {}) {
  return Response.json(data, { status, headers: { ...headers, ...extra } });
}

export class HttpError extends Error {
  constructor(status, code, extra) {
    super(code);
    this.status = status;
    this.extra = extra;
  }
}

export function failure(error) {
  // Never forward storage errors, URLs, token material or user input.
  return error instanceof HttpError
    ? json({ error: error.message }, error.status, error.extra)
    : json({ error: 'unavailable' }, 503);
}

export function sendClaim(claim) {
  if (!claim) throw new HttpError(404, 'gone');
  // Explicit allowlist. Never forward private management fields to a reader.
  const { ciphertext, iv, salt, seconds, remaining } = claim;
  const meta = { iv, salt, seconds, remaining };
  if (typeof ciphertext === 'string') return json({ ciphertext, ...meta });
  return new Response(ciphertext, {
    headers: { ...headers, 'Content-Type': BINARY, [META_HEADER]: JSON.stringify(meta) },
  });
}

export function checkBody(request, type, limit) {
  if (
    request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== type ||
    !['identity', null].includes(request.headers.get('Content-Encoding'))
  ) {
    throw new HttpError(415, 'content_type');
  }
  const header = request.headers.get('Content-Length');
  const length = header === null ? null : Number(header);
  if (!request.body || (length !== null && (!Number.isSafeInteger(length) || length <= 0)))
    throw new HttpError(400, 'invalid');
  if (length > limit) throw new HttpError(413, 'too_large');
  return length;
}

export async function readBytes(request, limit, declared) {
  // Both chunked uploads and incorrect length declarations must stay bounded.
  const reader = request.body.getReader();
  let bytes = new Uint8Array(declared ?? Math.min(limit, 65536));
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const next = length + value.byteLength;
    if (next > (declared ?? limit)) {
      await reader.cancel();
      throw new HttpError(413, 'too_large');
    }
    if (next > bytes.length) {
      const larger = new Uint8Array(Math.min(limit, Math.max(next, bytes.length * 2)));
      larger.set(bytes);
      bytes = larger;
    }
    bytes.set(value, length);
    length = next;
  }
  if (!length || (declared !== null && length !== declared)) throw new HttpError(400, 'invalid');
  return length === bytes.length ? bytes : bytes.slice(0, length);
}

export function readObject(text) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    /* Reject malformed input without including it in the response. */
  }
  throw new HttpError(400, 'invalid');
}

export async function readJson(request, limit) {
  const length = checkBody(request, 'application/json', limit);
  const bytes = await readBytes(request, limit, length);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new HttpError(400, 'invalid');
  }
  return readObject(text);
}
