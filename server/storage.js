import * as d1 from './d1.js';

// Both generations of 22-character links address the same object. A single
// atomic claim resolves the stored format. Never retry using a second route.
function object(env, version, id) {
  return env.NOTES.getByName(version === 1 ? id : 'v2:' + id);
}

export async function createNote(env, version, id, note) {
  if (version === 3 && (!(note.ciphertext instanceof Uint8Array) || !note.revokeHash)) {
    throw new TypeError('Invalid binary note');
  }
  if (env.NOTES) return object(env, version, id).create(note);
  return d1.create(env.DB, version, id, note);
}

export async function claimNote(env, version, id) {
  if (env.NOTES) return object(env, version, id).claim(version);
  return d1.claim(env.DB, version, id);
}

export async function noteStatus(env, id, revokeHash) {
  if (!revokeHash) return null;
  if (env.NOTES) return object(env, 3, id).status(revokeHash);
  return d1.status(env.DB, id, revokeHash);
}

export async function revokeNote(env, id, revokeHash) {
  if (!revokeHash) return false;
  if (env.NOTES) return object(env, 3, id).revoke(revokeHash);
  return d1.revoke(env.DB, id, revokeHash);
}
