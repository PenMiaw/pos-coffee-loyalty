// POS COFFEE — POST /api/receipts/<id>/claim: member claims a receipt,
// choosing Meal or Beverage. 1 stamp per full Rp 40,000; leftover NEVER
// carries over.
const { createHandler, send, readBody, memberById, pub, fmtRp, log, routeParam, store } = require('../../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const receipt = db.receipts.find(r => r.id === routeParam(req, 'receiptId', 2));
  if (!receipt) return send(res, 404, { ok: false, error: 'Receipt not found.' });
  if (receipt.claimed) return send(res, 400, { ok: false, error: 'Receipt already claimed.' });
  const passType = b.passType === 'meal' ? 'meal' : b.passType === 'beverage' ? 'beverage' : null;
  if (!passType) return send(res, 400, { ok: false, error: 'Choose Meal or Beverage.' });
  const stamps = Math.floor(receipt.total / db.settings.stampValue); // leftover NEVER carries over
  const member = memberById(db, receipt.memberId);
  if (passType === 'meal') member.mealStamps += stamps; else member.bevStamps += stamps;
  receipt.claimed = true; receipt.passType = passType; receipt.stamps = stamps;
  const leftover = receipt.total - stamps * db.settings.stampValue;
  log(db, `${member.name} claimed ${receipt.id} (${fmtRp(receipt.total)}) as ${passType}: +${stamps} stamp${stamps === 1 ? '' : 's'}${leftover ? `, ${fmtRp(leftover)} leftover does not carry over` : ''}.`);
  await store.save(db);
  return send(res, 200, { ok: true, receipt, member: pub(member), stamps, leftover,
    warnWaste: stamps === 0 });
});
