// POS COFFEE — POST /api/owner/cashier-pin: owner sets the cashier PIN (4–8 digits).
const { createHandler, send, readBody, needOwner, log, store } = require('../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  if (!/^\d{4,8}$/.test(String(b.pin || ''))) return send(res, 400, { ok: false, error: 'PIN must be 4–8 digits.' });
  db.settings.cashierPin = String(b.pin); db.settings.cashierPinSet = true;
  log(db, 'Cashier PIN was set.'); await store.save(db);
  return send(res, 200, { ok: true });
});
