// POS COFFEE — POST /api/reset: secret reset. PIN-gated, must type RESET.
// Wipes everything back to a fresh start; the owner code survives.
const { createHandler, send, readBody, needCashierPin, store } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const pin = needCashierPin(db, b); if (!pin.ok) return send(res, 403, pin);
  if (String(b.confirm || '') !== 'RESET') return send(res, 400, { ok: false, error: 'Type RESET to confirm.' });
  const ownerCode = db.settings.ownerCode;
  ctx.db = store.freshState();
  ctx.db.settings.ownerCode = ownerCode; // owner code survives a reset
  await store.save(ctx.db);
  return send(res, 200, { ok: true, message: 'App reset to a fresh start.' });
});
