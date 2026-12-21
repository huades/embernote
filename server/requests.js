import {
  BINARY,
  META_HEADER,
  MAX_CIPHER_BYTES,
  policies,
  validBytes,
  inRange,
  randomToken,
} from '../public/protocol.js';
import { HttpError, checkBody, readObject, readJson, readBytes } from './http.js';

const common = ['iv', 'salt', 'ttl', 'seconds', 'views', 'token'];
const fields = {
  1: new Set([...common, 'ciphertext']),
  2: new Set([...common, 'id', 'ciphertext']),
  3: new Set([...common, 'id', 'revokeHash']),
};

function validate(data, version) {
  const settings =
    version === 1
      ? [600, 3600, 86400, 604800].includes(data.ttl) &&
        [1, 3, 5].includes(data.views) &&
        [10, 30, 60, 300].includes(data.seconds)
      : validBytes(data.id, 16) &&
        Object.entries(policies).every(([name, range]) => inRange(data[name], range));
  if (
    !settings ||
    !Object.keys(data).every((key) => fields[version].has(key)) ||
    !validBytes(data.iv, 12) ||
    (data.salt !== null && !validBytes(data.salt, 16)) ||
    (data.token !== undefined && (typeof data.token !== 'string' || data.token.length > 2048)) ||
    (version === 3
      ? !validBytes(data.revokeHash, 32)
      : !validBytes(data.ciphertext, 17, version === 2 ? MAX_CIPHER_BYTES : 16400))
  ) {
    throw new HttpError(400, 'invalid');
  }
}

export function siteConfig(env) {
  const siteKey = env.TURNSTILE_SITE_KEY || '';
  if (Boolean(siteKey) !== Boolean(env.TURNSTILE_SECRET_KEY)) throw new HttpError(503, 'verification_config');
  return { siteKey };
}

async function verifyToken(token, secret, hostname) {
  if (!secret) return;
  if (!token) throw new HttpError(403, 'turnstile');
  let result;
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: token }),
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error();
    result = await response.json();
  } catch {
    throw new HttpError(503, 'verification_failed');
  }
  if (result?.success !== true || result.hostname !== hostname) throw new HttpError(403, 'turnstile');
}

// v3 validates settings and the optional challenge before buffering the ciphertext.
// v1 and v2 clients continue to post their original JSON envelopes.
export async function readCreation(request, env, hostname, version) {
  siteConfig(env);
  let data, length;
  if (version === 3) {
    length = checkBody(request, BINARY, MAX_CIPHER_BYTES);
    const header = request.headers.get(META_HEADER);
    if (!header || header.length > 3072) throw new HttpError(400, 'invalid');
    data = readObject(header);
  } else {
    data = await readJson(request, version === 2 ? Math.ceil((MAX_CIPHER_BYTES * 4) / 3) + 4096 : 25 * 1024);
  }
  validate(data, version);
  await verifyToken(data.token, env.TURNSTILE_SECRET_KEY, hostname);
  const { iv, salt, seconds, ttl, views } = data;
  const ciphertext = version === 3 ? await readBytes(request, MAX_CIPHER_BYTES, length) : data.ciphertext;
  if (ciphertext.length < 17) throw new HttpError(400, 'invalid');
  return {
    id: version === 1 ? randomToken(16) : data.id,
    note: {
      ciphertext,
      iv,
      salt,
      seconds,
      remaining: views,
      expiresAt: (Math.floor(Date.now() / 1000) + ttl) * 1000,
      ...(version === 3 ? { revokeHash: data.revokeHash } : {}),
    },
  };
}
