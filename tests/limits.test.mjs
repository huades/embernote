import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { onRequest } from '../functions/api/[[path]].js';
import { checkRate } from '../server/limits.js';

const origin = 'https://notes.example';
const budgets = [
  ['create', 'CREATE_LIMIT', 10],
  ['open', 'OPEN_LIMIT', 60],
  ['revoke', 'REVOKE_LIMIT', 20],
];

function request(ip, path = '/api/v3/notes', extra = {}) {
  const headers = { Origin: origin, 'Content-Type': 'application/json', ...extra };
  if (ip) headers['CF-Connecting-IP'] = ip;
  return new Request(origin + path, { method: 'POST', headers, body: '{}' });
}

test('Worker configuration and fallback enforce separate budgets for the three operations', async (t) => {
  const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.equal(new Set(config.ratelimits.map((rule) => rule.namespace_id)).size, budgets.length);
  t.mock.method(Date, 'now', () => 1_800_000_000_000);
  for (const [action, name, limit] of budgets) {
    const rule = config.ratelimits.find((rule) => rule.name === name);
    assert.match(rule.namespace_id, /^[1-9]\d*$/);
    assert.deepEqual(rule.simple, { limit, period: 60 });
    const results = await Promise.all(
      Array.from({ length: limit + 3 }, () => checkRate({}, request('192.0.2.1'), action)),
    );
    assert.equal(results.filter((wait) => wait === 0).length, limit);
    assert.equal(results.filter((wait) => wait === 60).length, 3);
    assert.equal(await checkRate({}, request('192.0.2.2'), action), 0);
  }
});

test('Pages limits span routes and API versions, ignore forwarding headers and reset after a minute', async (t) => {
  let now = 1_800_000_060_000;
  t.mock.method(Date, 'now', () => now);
  const check = (path, forwarded) =>
    checkRate({ CF_PAGES: '1' }, request('2001:db8::1', path, { 'X-Forwarded-For': forwarded }), 'create');
  for (let i = 0; i < 10; i++) assert.equal(await check('/api/notes', '192.0.2.' + i), 0);
  assert.equal(await check('/api/v2/notes', '192.0.2.20'), 60);
  now += 59_500;
  assert.equal(await check('/api/v3/notes', '192.0.2.21'), 1);
  now += 500;
  assert.equal(await check('/api/v3/notes', '192.0.2.22'), 0);
});

test('native calls use opaque, rotating source keys without URLs, secrets or client-chosen identifiers', async (t) => {
  const keys = [];
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const env = { OPEN_LIMIT: { limit: async ({ key }) => ({ success: keys.push(key) === 1 }) } };
  const first = request('192.0.2.10', '/api/v3/notes/private-note/open');
  const second = request('192.0.2.10', '/api/notes/other/open', { 'X-Forwarded-For': '192.0.2.11' });
  assert.equal(await checkRate(env, first, 'open'), 0);
  assert.equal(await checkRate(env, second, 'open'), 60);
  await checkRate(env, request('192.0.2.11'), 'open');
  now += 86_400_000;
  await checkRate(env, first, 'open');
  assert.equal(keys.length, 4);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
  assert.notEqual(keys[0], keys[3]);
  assert.doesNotMatch(keys.join(' '), /192\.0\.2\.|private-note|other|notes\.example/);
});

test('binding outages fall back to in-memory enforcement without storage', async (t) => {
  t.mock.method(Date, 'now', () => 1_800_000_180_000);
  const env = {
    CREATE_LIMIT: {
      limit: async () => {
        throw new Error('unavailable');
      },
    },
  };
  const source = request('192.0.2.23');
  for (let i = 0; i < 10; i++) assert.equal(await checkRate(env, source, 'create'), 0);
  assert.equal(await checkRate(env, source, 'create'), 60);
});

test('rate rejection runs before parsing the body, issuing a claim or touching stored data', async () => {
  const denied = { limit: async () => ({ success: false }) };
  const env = { NOTES: {}, CREATE_LIMIT: denied, OPEN_LIMIT: denied, REVOKE_LIMIT: denied };
  const route = '/api/v3/notes/' + 'A'.repeat(22);
  for (const path of ['/api/notes', '/api/v2/notes', '/api/v3/notes', route + '/open', route + '/revoke']) {
    const req = request('192.0.2.56', path);
    const response = await onRequest({ request: req, env });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('Retry-After'), '60');
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    assert.deepEqual(await response.json(), { error: 'rate_limited' });
    assert.equal(req.bodyUsed, false);
  }
  const config = await onRequest({ request: new Request(origin + '/api/config'), env });
  assert.equal(config.status, 200);
});
