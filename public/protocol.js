// Shared by the browser and both Cloudflare entry points. Only the small,
// non-secret note settings go into this header. The body is the GCM ciphertext.
export const META_HEADER = 'X-Ember-Note';
export const BINARY = 'application/octet-stream';
export const MAX_FILES = 8;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_OVERHEAD = 65536;
export const TAG_BYTES = 16;
export const MAX_CIPHER_BYTES = MAX_FILE_BYTES + MAX_OVERHEAD + TAG_BYTES;

export const policies = {
  ttl: { min: 60, max: 2592000 },
  seconds: { min: 1, max: 3600 },
  views: { min: 1, max: 100 },
};

export function inRange(value, { min, max }) {
  return Number.isInteger(value) && value >= min && value <= max;
}

// Enforce canonical unpadded base64url, including zero unused bits.
export function validBytes(value, min, max = min) {
  if (typeof value !== 'string') return false;
  const size = Math.floor((value.length * 3) / 4);
  const tail = value.length % 4;
  return (
    size >= min &&
    size <= max &&
    tail !== 1 &&
    (tail !== 2 || /[AQgw]$/.test(value)) &&
    (tail !== 3 || /[AEIMQUYcgkosw048]$/.test(value)) &&
    /^[\w-]+$/.test(value)
  );
}

// Only for short fields. Never encode attachment data here.
export function randomToken(length) {
  return base64url(crypto.getRandomValues(new Uint8Array(length)));
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export async function revokeDigest(secret) {
  if (!validBytes(secret, 32)) throw new TypeError('Invalid revocation secret');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return base64url(new Uint8Array(digest));
}
