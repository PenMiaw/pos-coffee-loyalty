// POS COFFEE — POST /api/reset: secret reset. OWNER ONLY (owner code or
// owner session token), must type RESET. Wipes members, receipts,
// redemptions and activity; settings survive (the owner code AND the
// cashier PIN keep working) and owner expenses are KEPT. Counters reset
// so the next member is POS-000001 again (the expense counter is kept
// ahead of the kept expenses so their ids never collide). The Cashier
// desk has no Reset button at all — a cashier PIN no longer authorises
// a reset, even if called directly.
const { createHandler, send, readBody, ownerFromToken, store } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  // Owner only: owner code, or a valid owner session token.
  const ownerOk = (b.code && String(b.code) === db.settings.ownerCode) ||
    (b.token && ownerFromToken(db, b.token));
  if (!ownerOk) return send(res, 403, { ok: false, error: 'Wrong code.' });
  if (String(b.confirm || '') !== 'RESET') return send(res, 400, { ok: false, error: 'Type RESET to confirm.' });
  const fresh = store.freshState();
  fresh.settings = db.settings;          // owner code + cashier PIN survive
  fresh.expenses = db.expenses;          // expenses are kept
  fresh.counters.expense = db.counters.expense || 0; // kept expense ids never reused
  ctx.db = fresh;
  await store.save(ctx.db);
  return send(res, 200, { ok: true, message: 'App reset to a fresh start.' });
});
