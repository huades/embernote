import { DurableObject } from 'cloudflare:workers';
import { onRequest } from '../functions/api/[[path]].js';
import { NoteStore } from './note.mjs';

// The namespace and the application are deployed as one Worker.
export class SecretNote extends DurableObject {
  async create(note) {
    await new NoteStore(this.ctx.storage).create(note);
  }

  async claim() {
    // Keep a claim exclusive until all attachment chunks have been read.
    return this.ctx.blockConcurrencyWhile(() => new NoteStore(this.ctx.storage).claim());
  }

  async alarm() {
    await new NoteStore(this.ctx.storage).alarm();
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
