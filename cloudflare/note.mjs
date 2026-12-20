// Each note has its own SQLite-backed Durable Object. Only await local
// storage inside these operations: input gates serialize read-modify-write.
export class NoteStore {
  constructor(storage) {
    this.storage = storage;
  }

  async create(note) {
    if (await this.storage.get('note')) throw new Error('Note already exists');
    // Issue both writes before yielding so they commit together.
    await Promise.all([this.storage.put('note', note), this.storage.setAlarm(note.expiresAt)]);
  }

  async claim() {
    const note = await this.storage.get('note');
    if (!note) return null;
    const { expiresAt, ...payload } = note;
    if (expiresAt <= Date.now() || payload.remaining < 1) {
      await this.storage.deleteAll();
      return null;
    }
    payload.remaining--;
    if (payload.remaining === 0) {
      // With the configured compatibility date this also removes the alarm.
      await this.storage.deleteAll();
    } else {
      await this.storage.put('note', { ...payload, expiresAt });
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
