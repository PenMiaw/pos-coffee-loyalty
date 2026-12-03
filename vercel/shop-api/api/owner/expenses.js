// POS COFFEE — POST /api/owner/expenses: owner adds an expense (for profit).
const { createHandler, send, readBody, needOwner, nextId, log, fmtRp, nowISO, store } = require('../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const amount = Math.floor(Number(b.amount));
  if (!amount || amount <= 0) return send(res, 400, { ok: false, error: 'Amount must be more than 0.' });
  const ex = { id: nextId(db, 'expense', 'EXP-'), label: String(b.label || 'Expense').trim(), amount, createdAt: nowISO() };
  db.expenses.unshift(ex); log(db, `Expense added — ${ex.label}: ${fmtRp(amount)}.`); await store.save(db);
  return send(res, 200, { ok: true, expense: ex });
});
