// POS COFFEE — DELETE /api/receipts/<id>: owner deletes a receipt.
// A claimed receipt's stamps are reversed from the member (never below 0).
const { createHandler, send, readBody, needOwner, memberById, log, routeParam, store } = require('../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'DELETE') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req).catch(() => ({}));
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const id = routeParam(req, 'id', 2);
  const i = db.receipts.findIndex(r => r.id === id);
  if (i < 0) return send(res, 404, { ok: false, error: 'Receipt not found.' });
  const r = db.receipts[i];
  if (r.claimed) { // claim reversal
    const member = memberById(db, r.memberId);
    if (member) { if (r.passType === 'meal') member.mealStamps = Math.max(0, member.mealStamps - r.stamps);
                  else member.bevStamps = Math.max(0, member.bevStamps - r.stamps); }
  }
  db.receipts.splice(i, 1);
  log(db, `Receipt ${id} was deleted${r.claimed ? ' and its stamps were reversed' : ''}.`); await store.save(db);
  return send(res, 200, { ok: true });
});
