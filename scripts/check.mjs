import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (name) => readFileSync(join(root, name));
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const source = (name) => decoder.decode(read(name));
const build = process.argv.includes('--build');
const files = new Map();
function checkTree(relative) {
  for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
    assert.doesNotMatch(entry.name, /[\uFFFD?]/u, entry.name);
    const file = relative + '/' + entry.name;
    if (entry.isDirectory()) {
      checkTree(file);
      continue;
    }
    if (extname(file) !== '.webp') files.set(file, source(file));
  }
}
for (const folder of ['public', 'functions', 'cloudflare', 'tests', 'scripts', 'docs']) checkTree(folder);
for (const name of [
  'schema.sql',
  'README.md',
  'package.json',
  'package-lock.json',
  'wrangler.jsonc',
  '.gitignore',
  '.gitattributes',
])
  files.set(name, source(name));
for (const [name, text] of files) {
  assert.doesNotMatch(text, /^\uFEFF|\uFFFD|[ \t]+$/mu, 'Invalid text or trailing spaces: ' + name);
  assert.ok(text.endsWith('\n'), 'Missing newline: ' + name);
  if (/\.[cm]?js$/.test(name)) execFileSync(process.execPath, ['--check', join(root, name)]);
  if (name.endsWith('.json')) JSON.parse(text);
}
console.log('UTF-8, whitespace, JSON and JavaScript syntax OK (' + files.size + ' text files)');
if (build) {
  const html = files.get('public/index.html');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'Duplicate HTML id');
  for (const file of ['app.js', 'settings.js', 'attachments.js']) {
    for (const [, id] of files.get('public/' + file).matchAll(/\$\(['"]([\w-]+)['"]\)/g)) {
      assert.ok(ids.includes(id), 'Missing DOM element: ' + id);
    }
  }
  const icons = files.get('public/icons.svg');
  for (const [, path, symbol] of html.matchAll(/(?:src|href)="\/([^"#]+)(?:#([^"]+))?"/g)) {
    assert.ok(read('public/' + path).length, 'Missing static asset: ' + path);
    if (symbol) assert.ok(icons.includes('id="' + symbol + '"'), 'Missing icon: ' + symbol);
  }
  assert.equal(read('public/envelope.webp').toString('ascii', 8, 12), 'WEBP');
  assert.ok(files.has('functions/api/[[path]].js'));
  assert.ok(JSON.parse(files.get('public/_routes.json')).include.includes('/api/*'));
  assert.ok(files.get('public/_headers').includes('Content-Security-Policy:'));
  const config = files.get('wrangler.jsonc');
  assert.match(config, /"main"\s*:\s*"(?:\.\/)?cloudflare\/worker\.mjs"/, 'Missing Worker entry');
  assert.match(config, /"run_worker_first"\s*:\s*\[\s*"\/api\/\*"/, 'API must run before assets');
  assert.match(config, /"name"\s*:\s*"NOTES"/, 'Missing Worker storage binding');
  assert.match(config, /"new_sqlite_classes"\s*:\s*\[\s*"SecretNote"/, 'Missing SQLite migration');
  assert.ok(files.has('cloudflare/worker.mjs'));
  for (const file of ['crypto.js', 'burn.js', 'fuse.js', 'settings.js', 'attachments.js'])
    await import('../public/' + file);
  console.log('Assets, DOM references, imports, Worker and Pages routes OK. Output: public/');
}
