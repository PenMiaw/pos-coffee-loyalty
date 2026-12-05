// POS COFFEE — POST /api/reset: secret reset. Cashier PIN gated, must
// type RESET. Wipes members, receipts, redemptions and activity; settings
// survive (the owner code AND the cashier PIN keep working) and owner
// expenses are KEPT. Counters reset so the next member is POS-000001
// again (the expense counter is kept ahead of the kept expenses so their
// ids never collide).
const { createHandler, send, readBody, needCashierPin, store } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  // Reset is PIN-gated in both desks: the Cashier desk sends the cashier
  // PIN, the Owner desk sends the owner code. Either one authorises it.
  if (b.code && String(b.code) === db.settings.ownerCode) {
    // owner authorised — fall through
  } else {
    const pin = needCashierPin(db, b); if (!pin.ok) return send(res, 403, pin);
  }
  if (String(b.confirm || '') !== 'RESET') return send(res, 400, { ok: false, error: 'Type RESET to confirm.' });
  const fresh = store.freshState();
  fresh.settings = db.settings;          // owner code + cashier PIN survive
  fresh.expenses = db.expenses;          // expenses are kept
  fresh.counters.expense = db.counters.expense || 0; // kept expense ids never reused
  ctx.db = fresh;
  await store.save(ctx.db);
  return send(res, 200, { ok: true, message: 'App reset to a fresh start.' });
});
