// Large bundles keep their ciphertext in immutable chunks. Claiming a view
// then updates only the small metadata record, even for multi-megabyte files.
const CHUNK = 512 * 1024;

export class NoteStore {
  constructor(storage) {
    this.storage = storage;
  }

  async create(note) {
    if (await this.storage.get('note')) throw new Error('Note already exists');
    const writes = [];
    if (note.ciphertext.length > CHUNK) {
      const { ciphertext, ...meta } = note;
      for (let i = 0; i < ciphertext.length; i += CHUNK) {
        writes.push(this.storage.put('part:' + writes.length, ciphertext.slice(i, i + CHUNK)));
      }
      note = { ...meta, parts: writes.length, length: ciphertext.length };
    }
    // Issue the writes and alarm together before yielding.
    await Promise.all([...writes, this.storage.put('note', note), this.storage.setAlarm(note.expiresAt)]);
  }

  async claim() {
    const note = await this.storage.get('note');
    if (!note) return null;
    const { expiresAt, parts, length, ...payload } = note;
    if (expiresAt <= Date.now() || payload.remaining < 1) {
      await this.storage.deleteAll();
      return null;
    }
    if (parts) {
      const values = await Promise.all(
        Array.from({ length: parts }, (_, i) => this.storage.get('part:' + i)),
      );
      payload.ciphertext = values.join('');
      if (payload.ciphertext.length !== length) throw new Error('Incomplete note');
      if (expiresAt <= Date.now()) {
        await this.storage.deleteAll();
        return null;
      }
    }
    payload.remaining--;
    if (payload.remaining === 0) {
      // With the configured compatibility date this also removes the alarm.
      await this.storage.deleteAll();
    } else {
      await this.storage.put('note', { ...note, remaining: payload.remaining });
    }
    return payload;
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
