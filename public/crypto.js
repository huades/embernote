export const MAX_BYTES = 16_384;
export const MAX_FILES = 8;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_OVERHEAD = 65_536;
const TAG_BYTES = 16;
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
  if (typeof value !== 'string') throw new TypeError('Expected a base64url string');
  const size = Math.floor((value.length * 3) / 4);
  const tail = value.length % 4;
  // Check unused bits too. An alternate spelling of a link must never claim a note.
  if (
    size < min ||
    size > max ||
    tail === 1 ||
    (tail === 2 && !/[AQgw]$/.test(value)) ||
    (tail === 3 && !/[AEIMQUYcgkosw048]$/.test(value)) ||
    !/^[\w-]+$/.test(value)
  ) {
    throw new TypeError('Invalid base64url field');
  }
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
    ciphertext: encode(new Uint8Array(encrypted)),
  };
}

async function decrypt({ iv, salt, ciphertext }, key, password, maxBytes, additionalData) {
  const params = aesParams(decode(iv, 12), additionalData);
  const encrypted = decode(ciphertext, 1 + TAG_BYTES, maxBytes + TAG_BYTES);
  const aesKey = await noteKey(key, password, salt === null ? null : decode(salt, 16), 'decrypt');
  return new Uint8Array(await crypto.subtle.decrypt(params, aesKey, encrypted));
}

// Legacy text links use the original fragment key directly.
export async function seal(text, password = '') {
  checkString(text);
  const bytes = encoder.encode(text);
  if (bytes.length < 1 || bytes.length > MAX_BYTES) throw new RangeError('Invalid message length');
  const key = encode(crypto.getRandomValues(new Uint8Array(32)));
  return { key, ...(await encrypt(bytes, key, password)) };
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

function checkContents(textSize, files) {
  if (!Number.isInteger(textSize) || textSize < 0 || textSize > MAX_BYTES) {
    throw new RangeError('Invalid message length');
  }
  if (!Array.isArray(files) || files.length > MAX_FILES || (!textSize && !files.length)) {
    throw new RangeError('Invalid attachment count');
  }
  let total = 0;
  for (const { name, type, size } of files) {
    checkString(name);
    if (!name || name === '.' || name === '..' || /[/\\\u0000-\u001f\u007f]/.test(name)) {
      throw new TypeError('Invalid file name');
    }
    if (typeof type !== 'string' || /[^\x20-\x7e]/.test(type)) throw new TypeError('Invalid file type');
    if (!Number.isInteger(size) || size < 0 || size > MAX_FILE_BYTES - total) {
      throw new RangeError('Invalid attachment size');
    }
    total += size;
  }
  return total;
}

// Wire format before encryption: big-endian header size, UTF-8 JSON header,
// raw UTF-8 text, then raw file bytes in header order. All metadata is private.
async function pack(text, files) {
  checkString(text);
  if (!Array.isArray(files) && !(typeof FileList !== 'undefined' && files instanceof FileList)) {
    throw new TypeError('Expected a list of files');
  }
  const message = encoder.encode(text);
  const attachments = Array.from(files);
  if (attachments.some((file) => !(file instanceof File))) throw new TypeError('Expected File objects');
  const total = checkContents(message.length, attachments);
  const header = encoder.encode(
    JSON.stringify({
      textSize: message.length,
      files: attachments.map(({ name, type, size }) => ({ name, type, size })),
    }),
  );
  const offset = 4 + header.length + message.length;
  if (offset > MAX_OVERHEAD) throw new RangeError('File metadata too large');
  const bytes = new Uint8Array(offset + total);
  new DataView(bytes.buffer).setUint32(0, header.length);
  bytes.set(header, 4);
  bytes.set(message, 4 + header.length);
  let position = offset;
  for (const file of attachments) {
    bytes.set(new Uint8Array(await file.arrayBuffer()), position);
    position += file.size;
  }
  return bytes;
}

function unpack(bytes) {
  const start = 4 + new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (start > MAX_OVERHEAD || start > bytes.length) throw new RangeError('Invalid bundle header');
  const { textSize, files } = JSON.parse(decoder.decode(bytes.subarray(4, start)));
  const total = checkContents(textSize, files);
  let position = start + textSize;
  if (position > MAX_OVERHEAD || position + total !== bytes.length)
    throw new RangeError('Invalid bundle size');
  const text = decoder.decode(bytes.subarray(start, position));
  const attachments = files.map(({ name, type, size }) => {
    const contents = bytes.subarray(position, position + size);
    position += size;
    return new File([contents], name, { type });
  });
  return { text, files: attachments };
}

// Only the fragment stays in the link. Send the other four fields to the API.
export async function sealBundle(text, files = [], password = '') {
  const bytes = await pack(text, files);
  const fragment = encode(crypto.getRandomValues(new Uint8Array(16)));
  const { id, key } = await parseFragment(fragment);
  return { fragment, id, ...(await encrypt(bytes, key, password, bundleContext)) };
}

export async function unsealBundle(packet, key, password = '') {
  const bytes = await decrypt(packet, key, password, MAX_FILE_BYTES + MAX_OVERHEAD, bundleContext);
  return unpack(bytes);
}
