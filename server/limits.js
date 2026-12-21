// Each operation has one budget across all API versions and note IDs.
const policies = {
  create: { binding: 'CREATE_LIMIT', limit: 10 },
  open: { binding: 'OPEN_LIMIT', limit: 60 },
  revoke: { binding: 'REVOKE_LIMIT', limit: 20 },
};
const period = 60;
const encoder = new TextEncoder();

// Do not put raw client addresses, note IDs or secrets into counter keys.
// Rotating the source digest daily limits correlation across days.
async function sourceKey(source, action) {
  const day = Math.floor(Date.now() / 86_400_000);
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`embernote:${day}:${source}`));
  return `embernote:${action}:` + btoa(String.fromCharCode(...new Uint8Array(digest)));
}

// Pages, local development and transient binding failures use bounded,
// per-isolate counters. This is a burst guard, not a global quota.
const counts = new Map();
const maxKeys = 4096;
let resetAt = 0;
function localLimit(key, limit) {
  const now = Date.now();
  const windowMs = period * 1000;
  if (now >= resetAt || now < resetAt - windowMs) {
    counts.clear();
    resetAt = now + windowMs;
  }
  const used = counts.get(key) ?? 0;
  if (used >= limit) return Math.ceil((resetAt - now) / 1000);
  if (used === 0 && counts.size >= maxKeys) counts.delete(counts.keys().next().value);
  counts.set(key, used + 1);
  return 0;
}

/** Return zero to proceed, otherwise a positive Retry-After value in seconds. */
export async function checkRate(env, request, action) {
  // Both management operations use the same credential and rate budget.
  const budget = action === 'status' ? 'revoke' : action;
  const { binding, limit } = policies[budget];
  const native = env[binding];
  // Cloudflare sets this header at the edge. The loopback server overwrites
  // it with the socket address. Never accept client-provided forwarded chains.
  const source = request.headers.get('CF-Connecting-IP');
  if (!source && !request.cf && !env.CF_PAGES && !native) return 0;
  const key = await sourceKey(source || 'unknown', budget);
  if (native) {
    try {
      const { success } = await native.limit({ key });
      // The platform does not return the precise end of the current window.
      return success ? 0 : period;
    } catch {
      // Keep basic abuse protection available even if the binding fails.
    }
  }
  return localLimit(key, limit);
}
