import { checkString, MAX_BYTES, pack, unpack } from './bundle.js';
import { MAX_CIPHER_BYTES, TAG_BYTES, validBytes, randomToken, revokeDigest } from './protocol.js';

export { MAX_BYTES } from './bundle.js';
export { MAX_FILES, MAX_FILE_BYTES } from './protocol.js';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const bundleContext = encoder.encode('sealed-note:bundle:v2');

function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64({ alphabet: 'base64url', omitPadding: true });
  // Older browsers limit the number of arguments in a single call.
  const parts = [];
  for (let i = 0; i < bytes.length; i += 16_384) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 16_384)));
  }
  return btoa(parts.join('')).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode(value, min, max = min) {
  if (!validBytes(value, min, max)) throw new TypeError('Invalid base64url field');
  const size = Math.floor((value.length * 3) / 4);
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(value, { alphabet: 'base64url' });
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = binary.charCodeAt(i);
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

// Omit optional fields for legacy links. Some browsers reject a present
// additionalData field whose value is undefined.
function aesParams(iv, additionalData) {
  const params = { name: 'AES-GCM', iv };
  if (additionalData !== undefined) params.additionalData = additionalData;
  return params;
}

async function encrypt(bytes, key, password, additionalData) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const salt = password ? crypto.getRandomValues(new Uint8Array(16)) : null;
  const aesKey = await noteKey(key, password, salt, 'encrypt');
  const encrypted = await crypto.subtle.encrypt(aesParams(iv, additionalData), aesKey, bytes);
  return {
    iv: encode(iv),
    salt: salt && encode(salt),
    ciphertext: new Uint8Array(encrypted),
  };
}

async function decrypt({ iv, salt, ciphertext }, key, password, maxBytes, additionalData) {
  const params = aesParams(decode(iv, 12), additionalData);
  const encrypted =
    ciphertext instanceof Uint8Array ? ciphertext : decode(ciphertext, 1 + TAG_BYTES, maxBytes + TAG_BYTES);
  if (encrypted.length <= TAG_BYTES || encrypted.length > maxBytes + TAG_BYTES)
    throw new RangeError('Invalid ciphertext length');
  const aesKey = await noteKey(key, password, salt === null ? null : decode(salt, 16), 'decrypt');
  return new Uint8Array(await crypto.subtle.decrypt(params, aesKey, encrypted));
}

// Legacy text links use the original fragment key directly.
export async function seal(text, password = '') {
  checkString(text);
  const bytes = encoder.encode(text);
  if (bytes.length < 1 || bytes.length > MAX_BYTES) throw new RangeError('Invalid message length');
  const key = randomToken(32);
  const packet = await encrypt(bytes, key, password);
  return { key, ...packet, ciphertext: encode(packet.ciphertext) };
}

export async function unseal(packet, key, password = '') {
  return decoder.decode(await decrypt(packet, key, password, MAX_BYTES));
}

export async function parseFragment(fragment) {
  if (typeof fragment !== 'string') throw new TypeError('Invalid fragment');
  if (fragment.length === 66 && fragment[22] === '.') {
    const [id, key] = fragment.split('.');
    decode(id, 16);
    decode(key, 32);
    return { id, key, version: 1 };
  }

  // v2: derive the public lookup ID and the private encryption key independently.
  const secret = await crypto.subtle.importKey('raw', decode(fragment, 16), 'HKDF', false, ['deriveBits']);
  const derive = async (purpose, bits) => {
    const params = {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32),
      info: encoder.encode('sealed-note:v2:' + purpose),
    };
    return encode(new Uint8Array(await crypto.subtle.deriveBits(params, secret, bits)));
  };
  const [id, key] = await Promise.all([derive('id', 128), derive('key', 256)]);
  return { id, key, version: 2 };
}

// The note secret and the sender's revocation secret are independent.
// Only their lookup ID and revocation digest may be sent during creation.
async function sealContents(text, files, password) {
  const bytes = await pack(text, files);
  const fragment = randomToken(16);
  const { id, key } = await parseFragment(fragment);
  return { fragment, id, ...(await encrypt(bytes, key, password, bundleContext)) };
}

export async function sealBinary(text, files = [], password = '') {
  const { fragment, id, iv, salt, ciphertext } = await sealContents(text, files, password);
  const secret = randomToken(32);
  return {
    recipient: fragment,
    manager: 'revoke.' + id + '.' + secret,
    ciphertext,
    metadata: { id, iv, salt, revokeHash: await revokeDigest(secret) },
  };
}

export function parseManager(fragment) {
  const fields = fragment.split('.');
  if (
    fields.length !== 3 ||
    fields[0] !== 'revoke' ||
    !validBytes(fields[1], 16) ||
    !validBytes(fields[2], 32)
  ) {
    throw new TypeError('Invalid management link');
  }
  return { id: fields[1], secret: fields[2] };
}

// Compatible JSON path for v2 fixtures and older clients.
export async function sealBundle(text, files = [], password = '') {
  const packet = await sealContents(text, files, password);
  return { ...packet, ciphertext: encode(packet.ciphertext) };
}

export async function unsealBundle(packet, key, password = '') {
  const bytes = await decrypt(packet, key, password, MAX_CIPHER_BYTES - TAG_BYTES, bundleContext);
  return unpack(bytes);
}
