// POS COFFEE — shared helpers for the explicit per-route Vercel functions.
// SINGLE-CARD MODEL (same as the Space Owner app): 1 stamp per full
// Rp 40,000 in ONE receipt, leftover never carries over, redeem only
// after 10 stamps, member picks Meal/Beverage when redeeming, no savings,
// no TRX-0000, secret reset (PIN-gated, type RESET), owner-only powers.
// Member PINs are stored server-side and NEVER sent to any client.
// Data lives in ./_store.js (Vercel KV when attached, in-memory otherwise).
// Zero dependencies. Files starting with _ are helpers, not routes.

const crypto = require('crypto');
const store = require('./_store');

const DRINKS = ['Blue Mist', 'Squeeze Mee'];
const fmtRp = n => 'Rp ' + Number(n || 0).toLocaleString('en-US'); // commas, no .00
const nowISO = () => new Date().toISOString();

function addOneMonth(d) {
  const next = new Date(d);
  next.setMonth(next.getMonth() + 1);
  return next;
}

// Start of a new card cycle: now, but always strictly after the previous
// cycleStart, so a restart is observable even if two restarts land in the
// same millisecond (ISO timestamps only have ms resolution).
function freshCycleStart(prevISO) {
  const prev = prevISO ? new Date(prevISO).getTime() : 0;
  const now = Date.now();
  return new Date(Math.max(now, prev + 1)).toISOString();
}

function nextId(db, kind, prefix) { db.counters[kind] += 1; return prefix + String(db.counters[kind]).padStart(6, '0'); }
// Next unused member code: POS- + zero-padded 6-digit sequence, skipping
// codes already in use (e.g. after deletions or a migration).
function nextMemberCode(db) {
  let n = (db.counters.member || 0) + 1;
  let code = 'POS-' + String(n).padStart(6, '0');
  while (db.members.some(m => m.id === code)) { n += 1; code = 'POS-' + String(n).padStart(6, '0'); }
  db.counters.member = n;
  return code;
}
function log(db, text, memberId) {
  const row = { id: nextId(db, 'activity', 'ACT-'), text, createdAt: nowISO() };
  if (memberId) row.memberId = memberId;
  db.activity.unshift(row);
}
function memberById(db, id) {
  if (id == null) return undefined;
  const key = String(id).toUpperCase();
  return db.members.find(m => String(m.id).toUpperCase() === key);
}
// Public member shape — the member PIN is NEVER sent to any client.
// Includes the card cycle: expires = cycleStart + 1 calendar month.
function pub(m) {
  if (!m) return m;
  const { pin, ...rest } = m;
  const cycleStart = rest.cycleStart || rest.joinedAt;
  const expires = addOneMonth(cycleStart).toISOString();
  return { ...rest, blocked: Boolean(m.blocked), cycleStart, savedRp: 0, expires, expired: Date.now() > new Date(expires).getTime() };
}
// Short member summary for owner/cashier lists.
function memberSummary(m) {
  if (!m) return m;
  return { id: m.id, name: m.name, code: m.id, stamps: m.stamps, blocked: Boolean(m.blocked), savedRp: 0, createdAt: m.joinedAt };
}
// Activity rows for one member. New rows carry memberId; old rows are
// matched by the member name/code in their text ("Fen (POS-000001) ...").
function memberActivity(db, member) {
  return db.activity.filter(a =>
    a.memberId === member.id ||
    (a.memberId == null && typeof a.text === 'string' &&
      (a.text.startsWith(member.name + ' ') || a.text.startsWith(member.name + ' (') ||
       a.text.includes('(' + member.id + ')'))));
}
// Public receipt shape, with the claiming member's name/code resolved.
// registeredBy is the cashier name recorded when the nota was registered
// (null on old receipts that predate cashier accounts).
function receiptPub(db, r) {
  const m = r.claimedBy ? memberById(db, r.claimedBy) : null;
  return { id: r.id, nota: r.nota, total: r.total, status: r.status,
    registeredBy: r.registeredBy || null,
    memberName: m ? m.name : null, memberCode: m ? m.id : null, createdAt: r.createdAt };
}
// Public redemption shape, with the member's name/code resolved.
function redemptionPub(db, r) {
  const m = r.memberId ? memberById(db, r.memberId) : null;
  return { id: r.id, memberId: r.memberId, memberName: m ? m.name : '—', memberCode: m ? m.id : '—',
    choice: r.choice, drink: r.drink || null, createdAt: r.createdAt };
}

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

// ---------- session tokens (stay-logged-in without storing PINs) ----------
// The server keeps one random secret in settings.sessionSecret (generated
// lazily on first login, saved with the shop state, survives reset because
// settings survive). A session token is HMAC-SHA256(secret, scope + secret
// credential) — opaque to the client, and it stops working the moment the
// credential behind it changes (member PIN reset, cashier PIN changed,
// owner code changed) or the account is blocked/deleted. Clients store
// ONLY the token + the public id (member code / cashier id); the owner
// code and every PIN stay server-side only.
function sessionSecret(db) {
  if (!db.settings.sessionSecret) db.settings.sessionSecret = crypto.randomBytes(32).toString('hex');
  return db.settings.sessionSecret;
}
function hmac(db, text) {
  return crypto.createHmac('sha256', sessionSecret(db)).update(String(text)).digest('hex');
}
function tokenEq(a, b) {
  try {
    const x = Buffer.from(String(a || ''), 'utf8'), y = Buffer.from(String(b || ''), 'utf8');
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  } catch { return false; }
}
function memberToken(db, member) { return hmac(db, 'member:' + member.id + '\u0000' + member.pin); }
function memberFromToken(db, code, token) {
  const m = memberById(db, code);
  if (!m || m.blocked || !token) return null;
  return tokenEq(token, memberToken(db, m)) ? m : null;
}
function cashierToken(db, cashierId, pin) { return hmac(db, 'cashier:' + cashierId + '\u0000' + pin); }
// Candidates for a cashier token: every named cashier + the legacy shared
// PIN ('legacy'). A blocked cashier's token never validates.
function cashierFromToken(db, token) {
  if (!token) return null;
  const cands = (db.cashiers || []).map(c => ({ id: c.id, name: c.name, pin: c.pin, blocked: c.blocked }));
  if (db.settings.cashierPinSet) cands.push({ id: 'legacy', name: 'Cashier', pin: db.settings.cashierPin, blocked: false });
  for (const c of cands) {
    if (!c.blocked && tokenEq(token, cashierToken(db, c.id, c.pin))) return { id: c.id, name: c.name };
  }
  return null;
}
function ownerToken(db) { return hmac(db, 'owner:\u0000' + db.settings.ownerCode); }
function ownerFromToken(db, token) { return !!token && tokenEq(token, ownerToken(db)); }

// Cashier PIN check: accepts the legacy shared cashier PIN OR any named
// cashier account's PIN (db.cashiers). A blocked cashier cannot use their
// PIN at all — the check fails with CASHIER_BLOCKED, so a blocked cashier
// cannot register notas (or reset member PINs). On success returns which
// cashier it was, so the caller can record who did it (receipt registeredBy).
// 'Cashier' is the name for the legacy shared PIN.
function needCashierPin(db, body) {
  // Token first: a saved cashier session re-validates without the PIN.
  if (body && body.token) {
    const c = cashierFromToken(db, body.token);
    if (c) return { ok: true, cashier: c };
    return { ok: false, error: 'Wrong cashier PIN.' };
  }
  const pin = String((body && body.pin) || '');
  const named = (db.cashiers || []).find(c => String(c.pin) === pin);
  if (named) {
    if (named.blocked) return { ok: false, error: 'CASHIER_BLOCKED' };
    return { ok: true, cashier: { id: named.id, name: named.name } };
  }
  if (db.settings.cashierPinSet && pin === db.settings.cashierPin) {
    const legacy = (db.cashiers || []).find(c => c.name.toLowerCase() === 'cashier');
    if (legacy && legacy.blocked) return { ok: false, error: 'CASHIER_BLOCKED' };
    return { ok: true, cashier: { id: 'legacy', name: 'Cashier' } };
  }
  if (!db.settings.cashierPinSet && !(db.cashiers || []).length) {
    return { ok: false, error: 'Cashier PIN not set yet — please ask the shop to set one first.' };
  }
  return { ok: false, error: 'Wrong cashier PIN.' };
}
function needOwner(db, body) {
  // Token first: a saved owner session re-validates without the code.
  if (body && body.token) {
    if (ownerFromToken(db, body.token)) return { ok: true };
    return { ok: false, error: 'Wrong code.' };
  }
  if (!body || body.code !== db.settings.ownerCode) return { ok: false, error: 'Wrong code.' };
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
// Handlers may replace ctx.db (the reset route does) — always use ctx.db,
// never a cached copy.
function createHandler(fn) {
  return async (req, res, ctx) => {
    if (handleOptions(req, res)) return;
    const ctx2 = ctx || { db: null };
    try {
      ctx2.db = await store.load();
      await fn(req, res, ctx2);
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

module.exports = { store, DRINKS, fmtRp, nowISO, addOneMonth, freshCycleStart, nextId, nextMemberCode,
  sessionSecret, memberToken, memberFromToken, cashierToken, cashierFromToken, ownerToken, ownerFromToken,
  log, memberById, pub, memberSummary, memberActivity, receiptPub, redemptionPub,
  send, readBody, needCashierPin, needOwner, handleOptions, createHandler, routeParam };
