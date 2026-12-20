export const MAX_BYTES = 16_384;
const TAG_BYTES = 16;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function encode(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

function decode(value, min, max = min) {
  if (typeof value !== 'string' || value.length > Math.ceil((max * 4) / 3) || !/^[\w-]+$/.test(value)) {
    throw new TypeError('Invalid base64url field');
  }
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (bytes.length < min || bytes.length > max || encode(bytes) !== value) {
    throw new TypeError('Invalid binary field');
  }
  return bytes;
}

export function validKey(key) {
  try {
    decode(key, 32);
    return true;
  } catch {
    return false;
  }
}

function checkString(value) {
  // Reject lone surrogates instead of silently replacing them during UTF-8 encoding.
  if (typeof value !== 'string' || /[\uD800-\uDFFF]/u.test(value)) {
    throw new TypeError('Expected a valid Unicode string');
  }
}

async function noteKey(key, password, salt, usage) {
  checkString(password);
  const rawKey = decode(key, 32);
  if (salt === null && password === '') {
    return crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, [usage]);
  }
  if (salt === null || !password) throw new TypeError('Incorrect password mode');

  // A fixed-width fragment secret and a separate password are both required.
  const input = encoder.encode('sealed-note:password:v1:' + key + ':' + password);
  const material = await crypto.subtle.importKey('raw', input, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

// Keep key in the URL fragment. Send only iv, salt and ciphertext to storage.
export async function seal(text, password = '') {
  checkString(text);
  const bytes = encoder.encode(text);
  if (bytes.length < 1 || bytes.length > MAX_BYTES) throw new RangeError('Invalid message length');

  const key = encode(crypto.getRandomValues(new Uint8Array(32)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const salt = password ? crypto.getRandomValues(new Uint8Array(16)) : null;
  const aesKey = await noteKey(key, password, salt, 'encrypt');
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, bytes);
  return {
    key,
    iv: encode(iv),
    salt: salt && encode(salt),
    ciphertext: encode(new Uint8Array(encrypted)),
  };
}

export async function unseal({ iv, salt, ciphertext }, key, password = '') {
  const params = { name: 'AES-GCM', iv: decode(iv, 12) };
  const encrypted = decode(ciphertext, 1 + TAG_BYTES, MAX_BYTES + TAG_BYTES);
  const aesKey = await noteKey(key, password, salt === null ? null : decode(salt, 16), 'decrypt');
  return decoder.decode(await crypto.subtle.decrypt(params, aesKey, encrypted));
}
