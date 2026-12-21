import { DurableObject } from 'cloudflare:workers';
import { onRequest } from '../functions/api/[[path]].js';
import { NoteStore } from './note.mjs';

// The namespace and the application are deployed as one Worker.
export class SecretNote extends DurableObject {
  async create(note) {
    return this.ctx.blockConcurrencyWhile(() => new NoteStore(this.ctx.storage).create(note));
  }

  async claim(version) {
    // Serialize the complete claim, including reading all attachment parts,
    // with sender revocation and expiry. Whichever commits first wins.
    return this.ctx.blockConcurrencyWhile(() => new NoteStore(this.ctx.storage).claim(version));
  }

  async status(revokeHash) {
    return this.ctx.blockConcurrencyWhile(() => new NoteStore(this.ctx.storage).status(revokeHash));
  }

  async revoke(revokeHash) {
    return this.ctx.blockConcurrencyWhile(() => new NoteStore(this.ctx.storage).revoke(revokeHash));
  }

  async alarm() {
    return this.ctx.blockConcurrencyWhile(() => new NoteStore(this.ctx.storage).alarm());
  }
}

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname.startsWith('/api/')) {
      return onRequest({ request, env });
    }
    return env.ASSETS.fetch(request);
  },
};
