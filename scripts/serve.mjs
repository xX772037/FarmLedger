// A tiny static web server for the site, with no downloads: `npm start`. The browser tests use it too.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const port = Number(process.env.PORT) || 8080;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };

createServer(async (req, res) => {
  let path;
  try { path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, ''); }
  catch { res.writeHead(400, { 'content-type': 'text/plain' }).end('Bad request'); return; }
  // app files only — never serve hidden files or directories (e.g. .git/config, .env)
  if (path.split(/[/\\]/).some(seg => seg.startsWith('.') && seg !== '.' && seg !== '')) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return;
  }
  const file = join(root, path.endsWith('/') ? path + 'index.html' : path);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); }
}).listen(port, () => console.log(`FarmLedger running at http://localhost:${port}/`));
