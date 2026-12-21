// The object name is shared by both short-link formats. Binary chunks can be
// larger, so a maximum-size attachment needs only four immutable parts.
const TEXT_CHUNK = 512 * 1024;
const BINARY_CHUNK = 1536 * 1024;

async function loadParts(storage, { parts, length, revokeHash }) {
  const values = await Promise.all(Array.from({ length: parts }, (_, i) => storage.get('part:' + i)));
  const valid = revokeHash ? (v) => v instanceof Uint8Array : (v) => typeof v === 'string';
  if (!values.every(valid) || values.reduce((sum, part) => sum + part.length, 0) !== length) {
    throw new Error('Incomplete note');
  }
  if (!revokeHash) return values.join('');
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const value of values) {
    bytes.set(value, offset);
    offset += value.length;
  }
  return bytes;
}

export class NoteStore {
  constructor(storage) {
    this.storage = storage;
  }

  async create(note) {
    if (await this.storage.get('note')) throw new Error('Note already exists');
    const writes = [];
    const binary = note.ciphertext instanceof Uint8Array;
    if (binary) note = { ...note, views: note.remaining };
    const chunkSize = binary ? BINARY_CHUNK : TEXT_CHUNK;
    // Keep large binaries separate even for one-shot links. A sender status
    // check needs only the metadata and must never load attachment chunks.
    if (note.ciphertext.length > (binary ? 65536 : TEXT_CHUNK)) {
      const { ciphertext, ...meta } = note;
      for (let i = 0; i < ciphertext.length; i += chunkSize) {
        writes.push(this.storage.put('part:' + writes.length, ciphertext.slice(i, i + chunkSize)));
      }
      note = { ...meta, parts: writes.length, length: ciphertext.length };
    }
    // Issue the writes and alarm together before yielding.
    await Promise.all([...writes, this.storage.put('note', note), this.storage.setAlarm(note.expiresAt)]);
  }

  async claim(version) {
    const note = await this.storage.get('note');
    if (!note) return null;
    if (note.expiresAt <= Date.now() || note.remaining < 1) {
      await this.storage.deleteAll();
      return null;
    }
    // Earlier Worker deployments pass no version and can only handle text.
    if (note.revokeHash && version !== 3) return null;
    const ciphertext = note.parts ? await loadParts(this.storage, note) : note.ciphertext;
    if (note.expiresAt <= Date.now()) {
      await this.storage.deleteAll();
      return null;
    }
    const remaining = note.remaining - 1;
    if (remaining === 0) {
      // With the configured compatibility date this also removes the alarm.
      await this.storage.deleteAll();
    } else {
      await this.storage.put('note', { ...note, remaining });
    }
    const { iv, salt, seconds } = note;
    return { ciphertext, iv, salt, seconds, remaining };
  }

  async status(revokeHash) {
    const note = await this.storage.get('note');
    if (!note?.revokeHash || note.revokeHash !== revokeHash) return null;
    const { remaining, views, expiresAt } = note;
    if (!views || remaining < 1 || expiresAt <= Date.now()) return null;
    return { remaining, views, expiresAt };
  }

  async revoke(revokeHash) {
    const note = await this.storage.get('note');
    if (!note) return false;
    const expired = note.expiresAt <= Date.now();
    if (!expired && (!note.revokeHash || revokeHash !== note.revokeHash)) return false;
    await this.storage.deleteAll();
    return !expired;
  }

  async alarm() {
    const note = await this.storage.get('note');
    if (note && note.expiresAt > Date.now()) {
      await this.storage.setAlarm(note.expiresAt);
    } else {
      await this.storage.deleteAll();
    }
  }
}
