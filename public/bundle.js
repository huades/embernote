import { MAX_FILES, MAX_FILE_BYTES, MAX_OVERHEAD } from './protocol.js';

export const MAX_BYTES = 16384;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function checkString(value) {
  // Reject lone surrogates instead of silently replacing them during UTF-8 encoding.
  if (typeof value !== 'string' || /[\uD800-\uDFFF]/u.test(value)) {
    throw new TypeError('Expected a valid Unicode string');
  }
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
export async function pack(text, files) {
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

export function unpack(bytes) {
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
