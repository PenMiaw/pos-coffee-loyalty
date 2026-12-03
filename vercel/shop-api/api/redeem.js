// POS COFFEE — POST /api/redeem: redeem a free pass, only after 10 stamps
// on that pass (Meal or Beverage).
const { createHandler, send, readBody, memberById, pub, nextId, log, nowISO, store } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const member = memberById(db, String(b.memberId || ''));
  if (!member) return send(res, 400, { ok: false, error: 'Member not found.' });
  const passType = b.passType === 'meal' ? 'meal' : b.passType === 'beverage' ? 'beverage' : null;
  if (!passType) return send(res, 400, { ok: false, error: 'Choose Meal or Beverage.' });
  const have = passType === 'meal' ? member.mealStamps : member.bevStamps;
  if (have < db.settings.redeemAt) return send(res, 400, { ok: false, error: `Need ${db.settings.redeemAt} stamps to redeem. You have ${have}.` });
  if (passType === 'meal') member.mealStamps -= db.settings.redeemAt; else member.bevStamps -= db.settings.redeemAt;
  const red = { id: nextId(db, 'redemption', 'RDM-'), memberId: member.id, passType, createdAt: nowISO() };
  db.redemptions.unshift(red);
  log(db, `${member.name} redeemed a free ${passType} (10 stamps).`);
  await store.save(db);
  return send(res, 200, { ok: true, redemption: red, member: pub(member) });
});
