// POS COFFEE — GET /api/members/<id>: member lookup by id (also used by barcode scan).
const { createHandler, send, memberById, pub, routeParam } = require('../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const id = routeParam(req, 'id', 2);
  const member = memberById(db, id);
  if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
  return send(res, 200, { ok: true, member: pub(member),
    receipts: db.receipts.filter(r => r.memberId === id),
    redemptions: db.redemptions.filter(r => r.memberId === id) });
});
