// POS COFFEE — /api/owner/* catch-all (one Serverless Function for the
// whole owner group, to stay under Vercel Hobby's 12-function limit).
// Dispatches on the path after /api/owner/: POST login, POST cashier-pin,
// POST change-code, POST set-stamps, POST reset-pin, POST block-member,
// POST delete-member, POST cashiers, DELETE cashiers/:id,
// POST block-cashier, POST change-cashier-pin, POST expenses,
// DELETE expenses/:id, GET dashboard.
// Single-card model: the owner is the only role that can set stamps
// (0–10, no passType); the owner can also reset a member PIN. Cashier PIN
// must be 4–6 digits and != owner code; owner code change is 4–12 digits.
// Cashiers are named accounts (audit trail, never a global block) — each
// one can be blocked/unblocked individually, see blockCashierHandler.
// URLs: /api/owner/login, /api/owner/cashier-pin, /api/owner/change-code,
// /api/owner/set-stamps, /api/owner/reset-pin, /api/owner/block-member,
// /api/owner/delete-member, /api/owner/cashiers, /api/owner/cashiers/:id,
// /api/owner/block-cashier, /api/owner/expenses, /api/owner/expenses/:id,
// /api/owner/dashboard.
const { createHandler, send, readBody, needOwner, memberById, pub, nextId, log, fmtRp, nowISO, freshCycleStart,
  receiptPub, redemptionPub, memberSummary, memberActivity, routeParam, store,
  ownerToken, ownerFromToken } = require('../_helpers');

// POST /api/owner/login: owner sign-in with the owner code.
async function ownerLoginHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const hadSecret = !!db.settings.sessionSecret;
  const token = ownerToken(db);
  if (!hadSecret) await store.save(db); // persist a lazily generated session secret
  return send(res, 200, { ok: true, token });
}

// POST /api/owner/cashier-pin: owner sets the cashier PIN (4–6 digits,
// must differ from the owner code). Until the owner sets one, the cashier
// desk stays locked for every PIN.
async function cashierPinHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  if (!/^\d{4,6}$/.test(String(b.pin || ''))) return send(res, 400, { ok: false, error: 'PIN must be 4–6 digits.' });
  if (String(b.pin) === db.settings.ownerCode) return send(res, 400, { ok: false, error: 'PIN_EQUALS_OWNER_CODE' });
  db.settings.cashierPin = String(b.pin); db.settings.cashierPinSet = true;
  log(db, 'Cashier PIN was set.'); await store.save(db);
  return send(res, 200, { ok: true });
}

// POST /api/owner/change-code: owner changes the owner code (4–12 digits).
async function changeCodeHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  if (!/^\d{4,12}$/.test(String(b.newCode || ''))) return send(res, 400, { ok: false, error: 'New code must be 4–12 digits.' });
  db.settings.ownerCode = String(b.newCode);
  const token = ownerToken(db); // fresh token: the old one dies with the old code
  await store.save(db);
  return send(res, 200, { ok: true, token });
}

// POST /api/owner/set-stamps: owner sets a member's stamps (0–10) on the
// single card. Setting to 10 restarts the cycle (cycleStart = now);
// savedRp is always cleared to 0.
async function setStampsHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const member = memberById(db, String(b.memberId || ''));
  if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
  const n = Math.floor(Number(b.stamps));
  if (isNaN(n) || n < 0 || n > 10) return send(res, 400, { ok: false, error: 'Stamps must be 0–10.' });
  member.stamps = n;
  member.savedRp = 0;
  if (n >= 10) member.cycleStart = freshCycleStart(member.cycleStart);
  log(db, `${member.name}'s stamps were set to ${n}.`, member.id);
  await store.save(db);
  return send(res, 200, { ok: true, member: pub(member) });
}

// POST /api/owner/reset-pin: owner resets a member's PIN (4–6 digits).
async function ownerResetPinHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const member = memberById(db, String(b.memberId || ''));
  if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
  if (!/^\d{4,6}$/.test(String(b.newPin || ''))) return send(res, 400, { ok: false, error: 'New PIN must be 4–6 digits.' });
  member.pin = String(b.newPin);
  log(db, `${member.name} (${member.id}) PIN was reset by the owner.`, member.id);
  await store.save(db);
  return send(res, 200, { ok: true });
}

// POST /api/owner/block-member: owner blocks or unblocks a member.
// Blocked members cannot log in, claim or redeem, and cannot re-register
// under the same name.
async function blockMemberHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const member = memberById(db, String(b.memberId || ''));
  if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
  const blocked = b.blocked === false ? false : true;
  member.blocked = blocked;
  log(db, blocked
    ? `${member.name} (${member.id}) was blocked by the owner.`
    : `${member.name} (${member.id}) was unblocked by the owner.`, member.id);
  await store.save(db);
  return send(res, 200, { ok: true, member: pub(member) });
}

// POST /api/owner/delete-member: owner deletes a member permanently.
// Their activity rows are removed; their claimed receipts STAY in shop
// sales totals but are unlinked (back to 'available', so the nota can be
// claimed again); their redemptions are KEPT as an audit trail (their
// name resolves to '—'). Stamps die with the member. No receipt or
// expense is ever deleted here.
async function deleteMemberHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const member = memberById(db, String(b.memberId || ''));
  if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
  // Remove the member's activity rows: rows carrying their memberId, plus
  // old rows matched by name/code in the text (same match as memberActivity).
  const theirs = new Set(memberActivity(db, member).map(a => a.id));
  db.activity = db.activity.filter(a => !theirs.has(a.id));
  // Unlink their claimed receipts: the nota stays in sales, available again.
  for (const r of db.receipts) {
    if (r.claimedBy === member.id) {
      r.status = 'available';
      r.claimedBy = null;
      r.claimedAt = null;
      r.claimStampsAdded = 0;
      r.claimCycleStart = null;
      delete r.claimRedemptionCount;
    }
  }
  // Redemptions are kept as an audit trail (name resolves to '—').
  db.members = db.members.filter(m => m.id !== member.id);
  await store.save(db);
  return send(res, 200, { ok: true });
}

// POST /api/owner/cashiers: owner adds a named cashier account {code,
// name, pin}. PIN 4–6 digits, must differ from the owner code. Duplicate
// cashier name (case-insensitive): if the existing cashier with that name
// is BLOCKED → 403 'CASHIER_BLOCKED' (a blocked cashier cannot make a
// duplicate account to evade the block); if not blocked → 400
// 'CASHIER_EXISTS'. The PIN is NEVER returned. Cashiers exist for the
// audit trail (every nota records registeredBy).
async function addCashierHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const name = String(b.name || '').trim();
  if (!name) return send(res, 400, { ok: false, error: 'Name is required.' });
  if (!/^\d{4,6}$/.test(String(b.pin || ''))) return send(res, 400, { ok: false, error: 'PIN must be 4–6 digits.' });
  if (String(b.pin) === db.settings.ownerCode) return send(res, 400, { ok: false, error: 'PIN_EQUALS_OWNER_CODE' });
  const dup = (db.cashiers || []).find(c => c.name.toLowerCase() === name.toLowerCase());
  if (dup) {
    if (dup.blocked) return send(res, 403, { ok: false, error: 'CASHIER_BLOCKED' });
    return send(res, 400, { ok: false, error: 'CASHIER_EXISTS' });
  }
  const cashier = { id: nextId(db, 'cashier', 'CSH-'), name, pin: String(b.pin), blocked: false, createdAt: nowISO() };
  db.cashiers.push(cashier);
  log(db, `Cashier ${name} was added.`);
  await store.save(db);
  return send(res, 200, { ok: true, cashier: { id: cashier.id, name: cashier.name, blocked: false, createdAt: cashier.createdAt } });
}

// DELETE /api/owner/cashiers/:id with JSON body {code}: owner deletes a
// cashier account. Their receipts STAY — registeredBy is a plain name
// string, so the audit trail keeps showing who registered each nota.
async function deleteCashierHandler(req, res, ctx) {
  if (req.method !== 'DELETE') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req).catch(() => ({}));
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const id = routeParam(req, 'id', 3);
  const i = (db.cashiers || []).findIndex(c => String(c.id) === String(id));
  if (i < 0) return send(res, 404, { ok: false, error: 'Cashier not found.' });
  const name = db.cashiers[i].name;
  db.cashiers.splice(i, 1);
  log(db, `Cashier ${name} was deleted.`);
  await store.save(db);
  return send(res, 200, { ok: true });
}

// POST /api/owner/block-cashier: owner blocks or unblocks one cashier.
// A blocked cashier cannot sign in and cannot use their PIN anywhere
// (needCashierPin fails CASHIER_BLOCKED). Their receipts keep showing
// their name — blocking is not deletion.
async function blockCashierHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const cashier = (db.cashiers || []).find(c => String(c.id).toUpperCase() === String(b.cashierId || '').toUpperCase());
  if (!cashier) return send(res, 404, { ok: false, error: 'Cashier not found.' });
  const blocked = b.blocked === false ? false : true;
  cashier.blocked = blocked;
  log(db, blocked
    ? `Cashier ${cashier.name} was blocked by the owner.`
    : `Cashier ${cashier.name} was unblocked by the owner.`);
  await store.save(db);
  return send(res, 200, { ok: true, cashier: { id: cashier.id, name: cashier.name, blocked: cashier.blocked } });
}

// POST /api/owner/change-cashier-pin: owner changes ONE cashier's PIN
// (the per-cashier Change PIN button beside Block/Delete). PIN must be
// 4-6 digits, != owner code, and not already used by another cashier —
// two cashiers sharing a PIN would make the nota audit trail ambiguous
// (needCashierPin finds the first PIN match). Changing the legacy
// 'Cashier' account's PIN also updates the shared cashier PIN setting,
// so blank-name legacy sign-in keeps working with the new PIN.
async function changeCashierPinHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const cashier = (db.cashiers || []).find(c => String(c.id).toUpperCase() === String(b.cashierId || '').toUpperCase());
  if (!cashier) return send(res, 404, { ok: false, error: 'Cashier not found.' });
  if (!/^\d{4,6}$/.test(String(b.pin || ''))) return send(res, 400, { ok: false, error: 'PIN must be 4–6 digits.' });
  if (String(b.pin) === db.settings.ownerCode) return send(res, 400, { ok: false, error: 'PIN_EQUALS_OWNER_CODE' });
  const dup = (db.cashiers || []).find(c => String(c.id) !== String(cashier.id) && String(c.pin) === String(b.pin));
  if (dup) return send(res, 400, { ok: false, error: 'CASHIER_PIN_EXISTS' });
  cashier.pin = String(b.pin);
  if (cashier.name.toLowerCase() === 'cashier') { db.settings.cashierPin = String(b.pin); db.settings.cashierPinSet = true; }
  log(db, `Cashier ${cashier.name}'s PIN was changed by the owner.`);
  await store.save(db);
  return send(res, 200, { ok: true, cashier: { id: cashier.id, name: cashier.name, blocked: Boolean(cashier.blocked) } });
}

// POST /api/owner/expenses: owner adds an expense (for profit).
async function expensesHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const label = String(b.label || '').trim();
  if (!label) return send(res, 400, { ok: false, error: 'Label is required.' });
  if (label.length > 80) return send(res, 400, { ok: false, error: 'Label is too long.' });
  const amount = Math.floor(Number(b.amount));
  if (!amount || amount <= 0) return send(res, 400, { ok: false, error: 'Amount must be more than 0.' });
  if (amount > 1000000000) return send(res, 400, { ok: false, error: 'Amount is too large.' });
  const ex = { id: nextId(db, 'expense', 'EXP-'), label, amount, createdAt: nowISO() };
  db.expenses.unshift(ex); log(db, `Expense added — ${ex.label}: ${fmtRp(amount)}.`); await store.save(db);
  return send(res, 200, { ok: true, expense: ex });
}

// DELETE /api/owner/expenses/:id with JSON body {code}: owner deletes one expense.
async function deleteExpenseHandler(req, res, ctx) {
  if (req.method !== 'DELETE') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req).catch(() => ({}));
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const id = routeParam(req, 'id', 3);
  const i = db.expenses.findIndex(e => String(e.id) === String(id));
  if (i < 0) return send(res, 404, { ok: false, error: 'Expense not found.' });
  db.expenses.splice(i, 1);
  await store.save(db);
  return send(res, 200, { ok: true });
}

// GET /api/owner/dashboard?code=&sort=&memberSort=: owner income /
// expenses / profit, plus receipts, redemptions, expenses and members.
// Receipts newest first by default (sort=oldest flips it); members by
// name by default (memberSort=newest/oldest sorts by joinedAt).
// NOTE: "expenses" is the expense list; the totals are also exposed as
// expensesTotal / profitOut numbers.
async function dashboardHandler(req, res, ctx) {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const url = new URL(req.url, 'http://x');
  const code = url.searchParams.get('code') || '';
  const token = url.searchParams.get('token') || '';
  // Saved owner sessions re-validate with the token, no code in the URL.
  if (token) { if (!ownerFromToken(db, token)) return send(res, 403, { ok: false, error: 'Wrong code.' }); }
  else if (code !== db.settings.ownerCode) return send(res, 403, { ok: false, error: 'Wrong code.' });
  const sort = url.searchParams.get('sort') || 'newest';
  const memberSort = url.searchParams.get('memberSort') || 'name';
  const byDate = (a, b) => sort === 'oldest' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt);
  const receipts = db.receipts.slice().sort(byDate).map(r => receiptPub(db, r));
  const redemptions = db.redemptions.slice().sort(byDate).map(r => redemptionPub(db, r));
  const expenses = db.expenses.slice().sort(byDate);
  let members = db.members.slice();
  if (memberSort === 'newest') members.sort((a, b) => b.joinedAt.localeCompare(a.joinedAt));
  else if (memberSort === 'oldest') members.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  else members.sort((a, b) => a.name.localeCompare(b.name));
  const income = db.receipts.reduce((s, r) => s + r.total, 0);
  const expensesTotal = db.expenses.reduce((s, e) => s + e.amount, 0);
  const cashiers = (db.cashiers || []).map(c => ({ id: c.id, name: c.name, blocked: Boolean(c.blocked), createdAt: c.createdAt }));
  return send(res, 200, { ok: true, income, expenses, expensesTotal, profitOut: expensesTotal,
    profit: income - expensesTotal,
    cashierPinSet: db.settings.cashierPinSet,
    ownerCodeIsDefault: db.settings.ownerCode === '666666',
    cashiers, receipts, redemptions,
    members: members.map(memberSummary) });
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
      case 'reset-pin': return ownerResetPinHandler(req, res, ctx);
      case 'block-member': return blockMemberHandler(req, res, ctx);
      case 'delete-member': return deleteMemberHandler(req, res, ctx);
      case 'cashiers': return addCashierHandler(req, res, ctx);
      case 'block-cashier': return blockCashierHandler(req, res, ctx);
      case 'change-cashier-pin': return changeCashierPinHandler(req, res, ctx);
      case 'expenses': return expensesHandler(req, res, ctx);
      case 'dashboard': return dashboardHandler(req, res, ctx);
    }
  }
  if (sub.length === 2 && sub[0] === 'cashiers') return deleteCashierHandler(req, res, ctx);
  if (sub.length === 2 && sub[0] === 'expenses') return deleteExpenseHandler(req, res, ctx);
  return send(res, 404, { ok: false, error: 'Not found.' });
});
