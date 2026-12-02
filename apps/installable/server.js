// POS COFFEE — Installable app (separate app, own link).
// Serves its own copy of the shared design (public/) at its own root,
// and proxies /api/* to the SHARED shop data service (SHOP_API_URL),
// so this app and the other app always see the same shop.
// Node.js built-in http only, no dependencies.
// Run:  SHOP_API_URL=http://localhost:3100 node server.js   (PORT env or 3001)
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3001;
const SHOP_API_URL = (process.env.SHOP_API_URL || 'http://localhost:3100').replace(/\/+$/, '');
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

function proxyApi(req, res) {
  const target = new URL(SHOP_API_URL + req.url);
  const lib = target.protocol === 'https:' ? https : http;
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const upstream = lib.request(target, { method: req.method, headers: { 'Content-Type': req.headers['content-type'] || 'application/json' } }, up => {
      res.writeHead(up.statusCode, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      up.pipe(res);
    });
    upstream.on('error', () => { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'Shop data service is not reachable. Check SHOP_API_URL.' })); });
    upstream.end(body);
  });
}

function serveStatic(req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.join(PUBLIC_DIR, p);
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE', 'Access-Control-Allow-Headers': 'Content-Type' }); return res.end(); }
  if (req.url.startsWith('/api/')) return proxyApi(req, res);
  serveStatic(req, res);
});
server.listen(PORT, () => console.log(`POS COFFEE Installable app on http://localhost:${PORT} (shop API: ${SHOP_API_URL})`));
