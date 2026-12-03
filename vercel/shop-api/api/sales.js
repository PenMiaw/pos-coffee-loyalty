// POS COFFEE — GET /api/sales: cashier Daily / Monthly selling totals.
const { createHandler, send } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const url = new URL(req.url, 'http://x');
  const pin = url.searchParams.get('pin') || '';
  if (db.settings.cashierPinSet && pin !== db.settings.cashierPin) return send(res, 403, { ok: false, error: 'Wrong cashier PIN.' });
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const daily = db.receipts.filter(r => r.createdAt.slice(0, 10) === today);
  const monthly = db.receipts.filter(r => r.createdAt.slice(0, 7) === month);
  const sum = a => a.reduce((s, r) => s + r.total, 0);
  return send(res, 200, { ok: true,
    daily: { count: daily.length, total: sum(daily) },
    monthly: { count: monthly.length, total: sum(monthly) } });
});
