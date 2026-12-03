// POS COFFEE — shared helpers for the explicit per-route Vercel functions.
// Same behaviour, validation and rules as the old single catch-all function:
// 1 stamp per full Rp 40,000 in ONE receipt, leftover never carries over,
// redeem only after 10 stamps, member picks Meal/Beverage when claiming,
// no savings, no TRX-0000, secret reset (PIN-gated, type RESET), owner-only
// powers. Member PINs are stored server-side and NEVER sent to any client.
// Data lives in ./_store.js (Vercel KV when attached, in-memory otherwise).
// Zero dependencies. Files starting with _ are helpers, not routes.

const store = require('./_store');

const fmtRp = n => 'Rp ' + Number(n || 0).toLocaleString('en-US'); // commas, no .00
const nowISO = () => new Date().toISOString();

function nextId(db, kind, prefix) { db.counters[kind] += 1; return prefix + String(db.counters[kind]).padStart(6, '0'); }
function log(db, text) { db.activity.unshift({ id: nextId(db, 'activity', 'ACT-'), text, createdAt: nowISO() }); }
function memberById(db, id) { return db.members.find(m => m.id === id); }
// Public member shape — the member PIN is NEVER sent to any client.
function pub(m) { if (!m) return m; const { pin, ...rest } = m; return rest; }

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(body);
}

function readBody(req) {
  // Vercel's Node runtime may already have parsed a JSON body into req.body.
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') { try { return Promise.resolve(req.body ? JSON.parse(req.body) : {}); } catch { return Promise.reject(new Error('bad json')); } }
    if (typeof req.body === 'object') return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}

function needCashierPin(db, body) {
  if (!db.settings.cashierPinSet) return { ok: false, error: 'Cashier PIN not set yet — please ask the shop to set one first.' };
  if (body.pin !== db.settings.cashierPin) return { ok: false, error: 'Wrong cashier PIN.' };
  return { ok: true };
}
function needOwner(db, body) {
  if (body.code !== db.settings.ownerCode) return { ok: false, error: 'Wrong code.' };
  return { ok: true };
}

function handleOptions(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE', 'Access-Control-Allow-Headers': 'Content-Type' });
    res.end();
    return true;
  }
  return false;
}

// Wraps a route handler: loads the shop state into ctx.db, answers CORS
// preflights, and turns any thrown error into a JSON 500 (as before).
// Handlers may replace ctx.db (the reset route does: fresh state, owner
// code kept) — always use ctx.db, never a cached copy.
function createHandler(fn) {
  return async (req, res) => {
    if (handleOptions(req, res)) return;
    const ctx = { db: null };
    try {
      ctx.db = await store.load();
      await fn(req, res, ctx);
    } catch (e) {
      if (res.writableEnded) return;
      return send(res, 500, { ok: false, error: String(e.message || e) });
    }
  };
}

// Dynamic route segment: Vercel puts it in req.query; fall back to the URL
// path (parts are the path split on '/', empty parts dropped, so the id in
// /api/members/<id>, /api/receipts/<id> and /api/receipts/<id>/claim is at
// index 2).
function routeParam(req, name, index) {
  if (req.query && req.query[name] != null) {
    const v = req.query[name];
    return decodeURIComponent(Array.isArray(v) ? v[0] : v);
  }
  try {
    const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean);
    return decodeURIComponent(parts[index] || '');
  } catch { return ''; }
}

module.exports = { store, fmtRp, nowISO, nextId, log, memberById, pub, send, readBody, needCashierPin, needOwner, handleOptions, createHandler, routeParam };
