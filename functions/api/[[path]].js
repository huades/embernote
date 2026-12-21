import { revokeDigest, validBytes } from '../../public/protocol.js';
import { json, failure, HttpError, readJson, sendClaim } from '../../server/http.js';
import { siteConfig, readCreation } from '../../server/requests.js';
import { checkRate } from '../../server/limits.js';
import { createNote, claimNote, noteStatus, revokeNote } from '../../server/storage.js';

// Shared by Pages Functions and the Worker. The storage implementation is
// selected by the deployment's existing NOTES or DB binding.
function route(path) {
  if (path === '/api/config') return { action: 'config' };
  const match = /^\/api\/(?:v([23])\/)?notes(?:\/([^/]+)\/(open|revoke|status))?$/.exec(path);
  if (!match || (match[3] && match[3] !== 'open' && match[1] !== '3')) throw new HttpError(404, 'gone');
  return { version: Number(match[1] || 1), id: match[2], action: match[3] || 'create' };
}

// Keep the original error code for old clients. Never include database details.
async function storage(version, operation) {
  try {
    return await operation();
  } catch {
    throw new HttpError(503, version === 3 ? 'storage' : 'unavailable');
  }
}

export async function onRequest({ request, env }) {
  try {
    const url = new URL(request.url);
    const { action, version, id } = route(url.pathname.replace(/\/$/, ''));
    const method = action === 'config' ? 'GET' : 'POST';
    if (request.method !== method) throw new HttpError(405, 'method', { Allow: method });
    if (method === 'POST' && request.headers.get('Origin') !== url.origin) throw new HttpError(403, 'origin');
    if (!env.NOTES && !env.DB) throw new HttpError(503, 'missing_db');
    if (action === 'config') return json(siteConfig(env));

    const wait = await checkRate(env, request, action);
    if (wait) throw new HttpError(429, 'rate_limited', { 'Retry-After': String(wait) });
    if (action === 'create') {
      const created = await readCreation(request, env, url.hostname, version);
      await storage(version, () => createNote(env, version, created.id, created.note));
      return json({ id: created.id, expiresAt: created.note.expiresAt }, 201);
    }
    if (!validBytes(id, 16)) throw new HttpError(404, 'gone');
    const data = await readJson(request, 128);
    if (action === 'revoke' || action === 'status') {
      if (!validBytes(data.secret, 32)) {
        if (action === 'status') throw new HttpError(404, 'gone');
        throw new HttpError(400, 'invalid');
      }
      if (Object.keys(data).length !== 1) throw new HttpError(400, 'invalid');
      const hash = await revokeDigest(data.secret);
      if (action === 'status') {
        const state = await storage(version, () => noteStatus(env, id, hash));
        if (!state) throw new HttpError(404, 'gone');
        const { remaining, views, expiresAt } = state;
        return json({ remaining, views, expiresAt });
      }
      const revoked = await storage(version, () => revokeNote(env, id, hash));
      if (!revoked) throw new HttpError(404, 'gone');
      return json({ revoked: true });
    }
    if (Object.keys(data).length) throw new HttpError(400, 'invalid');
    return sendClaim(await storage(version, () => claimNote(env, version, id)));
  } catch (error) {
    return failure(error);
  }
}
