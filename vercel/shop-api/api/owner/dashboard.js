// POS COFFEE — GET /api/owner/dashboard: owner income / expenses / profit.
const { createHandler, send } = require('../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const url = new URL(req.url, 'http://x');
  const code = url.searchParams.get('code') || '';
  if (code !== db.settings.ownerCode) return send(res, 403, { ok: false, error: 'Wrong code.' });
  const income = db.receipts.reduce((s, r) => s + r.total, 0);
  const out = db.expenses.reduce((s, e) => s + e.amount, 0);
  return send(res, 200, { ok: true, income, expenses: out, profit: income - out,
    expensesList: db.expenses.slice(0, 50) });
});
