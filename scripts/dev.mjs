import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';
import { onRequest } from '../functions/api/[[path]].js';
import { localDatabase } from './database.mjs';

const port = Number(process.env.PORT || 8788);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const hosts = new Set(['localhost', '127.0.0.1'].map((host) => new URL(`http://${host}:${port}`).host));
const env = { DB: localDatabase().DB };
const root = await realpath(new URL('../public/', import.meta.url));
const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.png', 'image/png'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
  ['.json', 'application/json'],
  ['.txt', 'text/plain; charset=utf-8'],
]);

// This project has one global /* rule for static files in Pages' _headers.
const rules = await readFile(join(root, '_headers'), 'utf8');
const headers = Object.fromEntries(
  [...rules.matchAll(/^[ \t]+([\w-]+):[ \t]*(.+)$/gm)].map(([, name, value]) => [name, value.trim()]),
);

async function serveFile(pathname, res) {
  const name = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  const type = types.get(extname(name));
  if (!type || !name.split('/').every((part) => /^[\p{L}\p{N}-][\p{L}\p{N}_. -]*$/u.test(part))) {
    return res.writeHead(404, headers).end();
  }
  const path = await realpath(join(root, name));
  if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) {
    return res.writeHead(404, headers).end();
  }
  const content = await readFile(path);
  res.writeHead(200, { ...headers, 'Content-Type': type, 'Content-Length': content.length }).end(content);
}

createServer(async (req, res) => {
  try {
    if (!hosts.has(req.headers.host) || !req.url.startsWith('/')) return res.writeHead(400).end();
    const url = new URL(`http://${req.headers.host}${req.url}`);
    const readOnly = req.method === 'GET' || req.method === 'HEAD';
    if (url.pathname.startsWith('/api/')) {
      const request = new Request(url, {
        method: req.method,
        headers: { ...req.headers, 'cf-connecting-ip': req.socket.remoteAddress },
        body: readOnly ? undefined : req.iterator({ destroyOnReturn: false }),
        duplex: 'half',
      });
      const response = await onRequest({ request, env });
      const body = Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(body);
    } else if (readOnly) {
      await serveFile(url.pathname, res);
    } else {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    }
  } catch (error) {
    const missing = error.code === 'ENOENT' || error.code === 'ENOTDIR';
    res.writeHead(missing ? 404 : error instanceof URIError ? 400 : 500, headers).end();
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`EmberNote  http://127.0.0.1:${port}/  (in-memory database)`);
});
