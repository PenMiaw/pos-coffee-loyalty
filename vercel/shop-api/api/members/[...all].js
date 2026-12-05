// POS COFFEE — /api/members/* catch-all (one Serverless Function for the
// whole members group, to stay under Vercel Hobby's 12-function limit).
// Dispatches on the path after /api/members/: POST register, POST login,
// POST reset-pin, POST cashier-login, GET :id. Single-card model: one
// stamps number per member, cycle starts at registration, PINs never sent
// to any client.
// URLs: /api/members/register, /api/members/login, /api/members/reset-pin,
// /api/members/cashier-login, /api/members/session, /api/members/cashier-session,
// /api/members/search?q=, /api/members/:id.
// NOTE: /api/members/cashier-login lives here only to stay under Vercel
// Hobby's 12-function limit (no new files) — it is a cashier route, not a
// member route.
const { createHandler, send, readBody, nextMemberCode, log, pub, memberActivity,
  redemptionPub, nowISO, needCashierPin, memberById, routeParam, store,
  memberToken, memberFromToken, cashierToken, cashierFromToken } = require('../_helpers');

// POST /api/members/register: member registration WITH PIN.
// New member signs up with Name + PIN (4–6 digits); the PIN is stored
// server-side and never sent to any client. Code is the next unused
// POS-000001-style sequence.
async function registerHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const name = String(b.name || '').trim();
  if (!name) return send(res, 400, { ok: false, error: 'Name is required.' });
  // A blocked member cannot make a duplicate account under the same name
  // to evade the block. Same-name registration of a non-blocked member
  // stays allowed (existing behaviour).
  if (db.members.some(x => x.name.toLowerCase() === name.toLowerCase() && x.blocked)) {
    return send(res, 403, { ok: false, error: 'ACCOUNT_BLOCKED' });
  }
  if (!/^\d{4,6}$/.test(String(b.pin || ''))) return send(res, 400, { ok: false, error: 'PIN must be 4–6 digits.' });
  const joinedAt = nowISO();
  const member = { id: nextMemberCode(db), name, pin: String(b.pin),
    joinedAt, stamps: 0, blocked: false, cycleStart: joinedAt, savedRp: 0 };
  db.members.push(member);
  log(db, `${name} (${member.id}) registered.`, member.id);
  const token = memberToken(db, member);
  await store.save(db); // also persists a lazily generated session secret
  return send(res, 200, { ok: true, member: pub(member), token });
}

// POST /api/members/login: member sign-in, member code (POS-...) or name
// (case-insensitive) + PIN.
async function loginHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const q = String(b.query || '').trim();
  const pin = String(b.pin || '');
  const member = /^POS-/i.test(q)
    ? memberById(db, q.toUpperCase())
    : db.members.find(x => x.name.toLowerCase() === q.toLowerCase());
  if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
  if (member.blocked) return send(res, 403, { ok: false, error: 'ACCOUNT_BLOCKED' });
  if (member.pin !== pin) return send(res, 403, { ok: false, error: 'Wrong PIN.' });
  const hadSecret = !!db.settings.sessionSecret;
  const token = memberToken(db, member);
  if (!hadSecret) await store.save(db); // persist a lazily generated session secret
  return send(res, 200, { ok: true, member: pub(member), token,
    activity: memberActivity(db, member).slice(0, 30),
    redeems: db.redemptions.filter(r => r.memberId === member.id).map(r => redemptionPub(db, r)) });
}

// POST /api/members/cashier-login {name, pin}: cashier sign-in.
// A named cashier account matching name (case-insensitive) is looked up
// first: if it is blocked the answer is always 403 'CASHIER_BLOCKED',
// checked BEFORE the PIN, so a blocked cashier always sees the blocked
// message. If it is not blocked and the PIN matches, it signs in as that
// cashier. Otherwise the legacy shared cashier PIN still works and signs
// in as 'Cashier' (id 'legacy') — unless the migrated 'Cashier' account
// itself is blocked, in which case that is CASHIER_BLOCKED too. Anything
// else is 403 'Wrong cashier PIN.' The PIN is never returned.
async function cashierLoginHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const name = String(b.name || '').trim();
  const pin = String(b.pin || '');
  const hadSecret = !!db.settings.sessionSecret;
  const done = async (cashier) => {
    const token = cashierToken(db, cashier.id, cashier.pin);
    if (!hadSecret) await store.save(db); // persist a lazily generated session secret
    return send(res, 200, { ok: true, cashier: { id: cashier.id, name: cashier.name, blocked: false }, token });
  };
  const named = name ? (db.cashiers || []).find(c => c.name.toLowerCase() === name.toLowerCase()) : null;
  if (named) {
    if (named.blocked) return send(res, 403, { ok: false, error: 'CASHIER_BLOCKED' });
    if (String(named.pin) === pin) return done(named);
    return send(res, 403, { ok: false, error: 'Wrong cashier PIN.' });
  }
  if (db.settings.cashierPinSet && pin === db.settings.cashierPin) {
    const legacy = (db.cashiers || []).find(c => c.name.toLowerCase() === 'cashier');
    if (legacy && legacy.blocked) return send(res, 403, { ok: false, error: 'CASHIER_BLOCKED' });
    return done({ id: 'legacy', name: 'Cashier', pin: db.settings.cashierPin });
  }
  // Blank-name sign-in (the old /api/sales PIN check) accepted ANY valid
  // cashier PIN and opened the desk as 'Cashier' — keep that: a named
  // cashier's PIN with no name signs in as that cashier.
  if (!name) {
    const any = (db.cashiers || []).find(c => String(c.pin) === pin);
    if (any) {
      if (any.blocked) return send(res, 403, { ok: false, error: 'CASHIER_BLOCKED' });
      return done(any);
    }
  }
  return send(res, 403, { ok: false, error: 'Wrong cashier PIN.' });
}

// GET /api/members/<id>: member lookup by POS code (also used by barcode scan).
async function lookupHandler(req, res, ctx) {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const id = routeParam(req, 'id', 2);
  const member = memberById(db, id);
  if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
  return send(res, 200, { ok: true, member: pub(member),
    activity: memberActivity(db, member).slice(0, 30),
    redeems: db.redemptions.filter(r => r.memberId === member.id).map(r => redemptionPub(db, r)) });
}

// GET /api/members/search?q=: Find a member by partial name or member
// code, case-insensitive (the Cashier desk "Find a member" box). Returns
// up to 20 public member summaries, name order. An exact code also
// matches here (the code contains the query), so one box serves both.
async function searchHandler(req, res, ctx) {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const url = new URL(req.url, 'http://x');
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  if (!q) return send(res, 400, { ok: false, error: 'Search text is required.' });
  const matches = db.members
    .filter(m => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 20);
  return send(res, 200, { ok: true, members: matches.map(pub) });
}

// POST /api/members/session {code, token}: re-validate a saved member
// session (refresh restore). Fails when the member was deleted, blocked,
// or their PIN changed (the token is bound to the PIN).
async function sessionHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const member = memberFromToken(db, String(b.code || ''), String(b.token || ''));
  if (!member) return send(res, 403, { ok: false, error: 'Session expired.' });
  return send(res, 200, { ok: true, member: pub(member),
    activity: memberActivity(db, member).slice(0, 30),
    redeems: db.redemptions.filter(r => r.memberId === member.id).map(r => redemptionPub(db, r)) });
}

// POST /api/members/cashier-session {cashierId, token}: re-validate a
// saved cashier session. Fails when the cashier was deleted, blocked, or
// their PIN changed.
async function cashierSessionHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const cashier = cashierFromToken(db, String(b.token || ''));
  if (!cashier) return send(res, 403, { ok: false, error: 'Session expired.' });
  if (b.cashierId && String(b.cashierId) !== String(cashier.id)) return send(res, 403, { ok: false, error: 'Session expired.' });
  return send(res, 200, { ok: true, cashier: { id: cashier.id, name: cashier.name, blocked: false } });
}

// POST /api/members/reset-pin: cashier resets a member's PIN (4–6 digits).
// Cashier PIN gated; only the owner can set stamps, but the cashier can
// reset a member PIN.
async function resetPinHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const pin = needCashierPin(db, b); if (!pin.ok) return send(res, 403, pin);
  const member = memberById(db, String(b.memberId || ''));
  if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
  if (!/^\d{4,6}$/.test(String(b.newPin || ''))) return send(res, 400, { ok: false, error: 'New PIN must be 4–6 digits.' });
  member.pin = String(b.newPin);
  log(db, `${member.name} (${member.id}) PIN was reset.`, member.id);
  await store.save(db);
  return send(res, 200, { ok: true });
}

module.exports = createHandler(async (req, res, ctx) => {
  const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean);
  const sub = parts.slice(2); // after 'api', 'members'
  if (sub.length === 1 && sub[0] === 'register') return registerHandler(req, res, ctx);
  if (sub.length === 1 && sub[0] === 'login') return loginHandler(req, res, ctx);
  if (sub.length === 1 && sub[0] === 'reset-pin') return resetPinHandler(req, res, ctx);
  if (sub.length === 1 && sub[0] === 'cashier-login') return cashierLoginHandler(req, res, ctx);
  if (sub.length === 1 && sub[0] === 'session') return sessionHandler(req, res, ctx);
  if (sub.length === 1 && sub[0] === 'cashier-session') return cashierSessionHandler(req, res, ctx);
  if (sub.length === 1 && sub[0] === 'search') return searchHandler(req, res, ctx);
  if (sub.length === 1) return lookupHandler(req, res, ctx);
  return send(res, 404, { ok: false, error: 'Not found.' });
});
