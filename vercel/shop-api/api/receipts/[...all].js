// POS COFFEE — /api/receipts/* catch-all (one Serverless Function for the
// receipt-detail group, to stay under Vercel Hobby's 12-function limit).
// Dispatches on the path after /api/receipts/: DELETE :id, POST :id/claim.
// Route logic is copied verbatim from the old per-route files
// (api/receipts/[id].js, [id]/claim.js) — same stamp rules: 1 stamp per
// full Rp 40,000, leftover never carries over, Meal/Beverage choice,
// double-claim rejected, claimed stamps reversed on delete.
// URLs unchanged: /api/receipts/:id, /api/receipts/:id/claim.
// (POST /api/receipts itself is the exact file api/receipts.js.)
const { createHandler, send, readBody, needOwner, memberById, pub, fmtRp, log, routeParam, store } = require('../_helpers');

// DELETE /api/receipts/<id>: owner deletes a receipt.
// A claimed receipt's stamps are reversed from the member (never below 0).
async function deleteHandler(req, res, ctx) {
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
}

// POST /api/receipts/<id>/claim: member claims a receipt,
// choosing Meal or Beverage. 1 stamp per full Rp 40,000; leftover NEVER
// carries over.
async function claimHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const receipt = db.receipts.find(r => r.id === routeParam(req, 'id', 2));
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
}

module.exports = createHandler(async (req, res, ctx) => {
  const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean);
  const sub = parts.slice(2); // after 'api', 'receipts'
  if (sub.length === 2 && sub[1] === 'claim') return claimHandler(req, res, ctx);
  if (sub.length === 1) return deleteHandler(req, res, ctx);
  return send(res, 404, { ok: false, error: 'Not found.' });
});
