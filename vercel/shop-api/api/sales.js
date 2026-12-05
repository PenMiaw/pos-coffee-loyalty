// POS COFFEE — GET /api/sales: cashier Daily / Monthly selling totals.
// PIN check: a named cashier's PIN or the legacy shared PIN. As before,
// when no cashier PIN is set at all (and no cashier accounts exist yet)
// the totals are open — the desk locks only once a PIN exists.
const { createHandler, send, cashierFromToken } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const url = new URL(req.url, 'http://x');
  const pin = url.searchParams.get('pin') || '';
  const token = url.searchParams.get('token') || '';
  const anyPinConfigured = db.settings.cashierPinSet || (db.cashiers || []).length > 0;
  // A saved cashier session re-validates with its token, no PIN in the URL.
  const pinOk = (token ? !!cashierFromToken(db, token) : false)
    || (db.cashiers || []).some(c => String(c.pin) === pin)
    || (db.settings.cashierPinSet && pin === db.settings.cashierPin);
  if (anyPinConfigured && !pinOk) return send(res, 403, { ok: false, error: 'Wrong cashier PIN.' });
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const daily = db.receipts.filter(r => r.createdAt.slice(0, 10) === today);
  const monthly = db.receipts.filter(r => r.createdAt.slice(0, 7) === month);
  const sum = a => a.reduce((s, r) => s + r.total, 0);
  return send(res, 200, { ok: true,
    daily: { count: daily.length, total: sum(daily) },
    monthly: { count: monthly.length, total: sum(monthly) } });
});
