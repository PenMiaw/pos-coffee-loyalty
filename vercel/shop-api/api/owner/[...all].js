// POS COFFEE — /api/owner/* catch-all (one Serverless Function for the
// whole owner group, to stay under Vercel Hobby's 12-function limit).
// Dispatches on the path after /api/owner/: POST login, POST cashier-pin,
// POST change-code, POST set-stamps, POST expenses, GET dashboard.
// Route logic is copied verbatim from the old per-route files
// (api/owner/login.js, cashier-pin.js, change-code.js, set-stamps.js,
// expenses.js, dashboard.js) — same owner-code checks, same responses.
// URLs unchanged: /api/owner/login, /api/owner/cashier-pin,
// /api/owner/change-code, /api/owner/set-stamps, /api/owner/expenses,
// /api/owner/dashboard.
const { createHandler, send, readBody, needOwner, memberById, pub, nextId, log, fmtRp, nowISO, store } = require('../_helpers');

// POST /api/owner/login: owner sign-in with the owner code.
async function ownerLoginHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  return send(res, 200, { ok: true });
}

// POST /api/owner/cashier-pin: owner sets the cashier PIN (4–8 digits).
async function cashierPinHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  if (!/^\d{4,8}$/.test(String(b.pin || ''))) return send(res, 400, { ok: false, error: 'PIN must be 4–8 digits.' });
  db.settings.cashierPin = String(b.pin); db.settings.cashierPinSet = true;
  log(db, 'Cashier PIN was set.'); await store.save(db);
  return send(res, 200, { ok: true });
}

// POST /api/owner/change-code: owner changes the owner code (4–8 digits).
async function changeCodeHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  if (!/^\d{4,8}$/.test(String(b.newCode || ''))) return send(res, 400, { ok: false, error: 'New code must be 4–8 digits.' });
  db.settings.ownerCode = String(b.newCode); await store.save(db);
  return send(res, 200, { ok: true });
}

// POST /api/owner/set-stamps: owner sets a member's stamps (0–10)
// on one pass (Meal or Beverage).
async function setStampsHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const member = memberById(db, String(b.memberId || ''));
  if (!member) return send(res, 400, { ok: false, error: 'Member not found.' });
  const n = Math.floor(Number(b.stamps));
  if (isNaN(n) || n < 0 || n > 10) return send(res, 400, { ok: false, error: 'Stamps must be 0–10.' });
  if (b.passType === 'meal') member.mealStamps = n; else if (b.passType === 'beverage') member.bevStamps = n;
  else return send(res, 400, { ok: false, error: 'Choose Meal or Beverage.' });
  log(db, `${member.name}'s ${b.passType} stamps were set to ${n}.`); await store.save(db);
  return send(res, 200, { ok: true, member: pub(member) });
}

// POST /api/owner/expenses: owner adds an expense (for profit).
async function expensesHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const amount = Math.floor(Number(b.amount));
  if (!amount || amount <= 0) return send(res, 400, { ok: false, error: 'Amount must be more than 0.' });
  const ex = { id: nextId(db, 'expense', 'EXP-'), label: String(b.label || 'Expense').trim(), amount, createdAt: nowISO() };
  db.expenses.unshift(ex); log(db, `Expense added — ${ex.label}: ${fmtRp(amount)}.`); await store.save(db);
  return send(res, 200, { ok: true, expense: ex });
}

// GET /api/owner/dashboard: owner income / expenses / profit.
async function dashboardHandler(req, res, ctx) {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const url = new URL(req.url, 'http://x');
  const code = url.searchParams.get('code') || '';
  if (code !== db.settings.ownerCode) return send(res, 403, { ok: false, error: 'Wrong code.' });
  const income = db.receipts.reduce((s, r) => s + r.total, 0);
  const out = db.expenses.reduce((s, e) => s + e.amount, 0);
  return send(res, 200, { ok: true, income, expenses: out, profit: income - out,
    expensesList: db.expenses.slice(0, 50) });
}

module.exports = createHandler(async (req, res, ctx) => {
  const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean);
  const sub = parts.slice(2); // after 'api', 'owner'
  if (sub.length === 1) {
    switch (sub[0]) {
      case 'login': return ownerLoginHandler(req, res, ctx);
      case 'cashier-pin': return cashierPinHandler(req, res, ctx);
      case 'change-code': return changeCodeHandler(req, res, ctx);
      case 'set-stamps': return setStampsHandler(req, res, ctx);
      case 'expenses': return expensesHandler(req, res, ctx);
      case 'dashboard': return dashboardHandler(req, res, ctx);
    }
  }
  return send(res, 404, { ok: false, error: 'Not found.' });
});
