// POS COFFEE — POST /api/owner/set-stamps: owner sets a member's stamps (0–10)
// on one pass (Meal or Beverage).
const { createHandler, send, readBody, needOwner, memberById, pub, log, store } = require('../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const member = memberById(db, String(b.memberId || ''));
  if (!member) return send(res, 400, { ok: false, error: 'Member not found.' });
  const n = Math.floor(Number(b.stamps));
  if (isNaN(n) || n < 0 || n > 10) return send(res, 400, { ok: false, error: 'Stamps must be 0–10.' });
  if (b.passType === 'meal') member.mealStamps = n; else if (b.passType === 'beverage') member.bevStamps = n;
  else return send(res, 400, { ok: false, error: 'Choose Meal or Beverage.' });
  log(db, `${member.name}'s ${b.passType} stamps were set to ${n}.`); await store.save(db);
  return send(res, 200, { ok: true, member: pub(member) });
});
