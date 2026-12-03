// POS COFFEE — GET /api/info: public shop info (no secrets).
const { createHandler, send } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  return send(res, 200, { ok: true, shopName: db.settings.shopName,
    stampValue: db.settings.stampValue, redeemAt: db.settings.redeemAt,
    cashierPinSet: db.settings.cashierPinSet, memberCount: db.members.length });
});
