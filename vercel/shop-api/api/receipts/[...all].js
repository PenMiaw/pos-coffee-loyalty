// POS COFFEE — /api/receipts/* catch-all (one Serverless Function for the
// receipt-detail group, to stay under Vercel Hobby's 12-function limit).
// Dispatches on the path after /api/receipts/: POST claim, DELETE :id,
// plus the legacy POST :id/claim alias.
// Single-card rules: 1 stamp per full Rp 40,000 in ONE nota, leftover
// never carries over, claim capped at the stamps remaining to 10, card
// full (10) rejects with CARD_FULL, an expired cycle restarts before the
// claim counts, reaching 10 stamps restarts the cycle. Owner delete of a
// claimed nota reverses the claim, refused with REDEEMED_AFTER_CLAIM once
// the member redeemed after that claim.
// URLs: /api/receipts/claim, /api/receipts/:id, /api/receipts/:id/claim.
const { createHandler, send, readBody, needOwner, memberById, pub, fmtRp, log, addOneMonth, freshCycleStart, routeParam, store } = require('../_helpers');

// Shared claim logic: member claims one nota by its number (case-insensitive).
async function claimCore(db, memberId, nota) {
  const member = memberById(db, String(memberId || ''));
  if (!member) return { status: 404, body: { ok: false, error: 'Member not found.' } };
  if (member.blocked) return { status: 403, body: { ok: false, error: 'ACCOUNT_BLOCKED' } };
  const key = String(nota || '').trim().toLowerCase();
  const receipt = db.receipts.find(r => String(r.nota).toLowerCase() === key);
  if (!receipt) return { status: 404, body: { ok: false, error: 'NOTA_NOT_FOUND' } };
  if (receipt.status === 'used') return { status: 400, body: { ok: false, error: 'NOTA_USED' } };
  if (member.stamps >= db.settings.redeemAt) return { status: 400, body: { ok: false, error: 'CARD_FULL' } };

  const now = new Date();
  // Snapshot the pre-claim card state so the owner can reverse this
  // claim exactly by deleting the nota.
  const cycleStartBefore = member.cycleStart;
  let stamps = member.stamps;
  let cycleStart = member.cycleStart;
  // An expired cycle restarts before this claim counts.
  if (now.getTime() > addOneMonth(cycleStart).getTime()) {
    stamps = 0;
    cycleStart = freshCycleStart(cycleStartBefore);
    log(db, `${member.name} (${member.id}) card cycle restarted (expired).`, member.id);
  }
  // Strict per-receipt math: full Rp 40,000 blocks in THIS nota only,
  // capped at the stamps remaining to 10. The remainder is discarded —
  // it never carries over and is never banked.
  const earned = Math.floor(receipt.total / db.settings.stampValue);
  const added = Math.min(earned, db.settings.redeemAt - stamps);
  stamps += added;
  if (stamps >= db.settings.redeemAt) cycleStart = freshCycleStart(cycleStartBefore);

  member.stamps = stamps;
  member.savedRp = 0;
  member.cycleStart = cycleStart;
  receipt.status = 'used';
  receipt.claimedBy = member.id;
  receipt.claimedAt = now.toISOString();
  receipt.claimStampsAdded = added;
  receipt.claimCycleStart = cycleStartBefore;
  receipt.claimRedemptionCount = db.counters.redemption; // redemptions so far; a later one blocks reversal
  const leftover = receipt.total - earned * db.settings.stampValue;
  log(db, `${member.name} claimed ${receipt.nota} (${fmtRp(receipt.total)}): +${added} stamp${added === 1 ? '' : 's'}${leftover ? `, ${fmtRp(leftover)} leftover does not carry over` : ''}.`, member.id);
  await store.save(db);
  return { status: 200, body: { ok: true, member: pub(member), stampsAdded: added, total: receipt.total } };
}

// POST /api/receipts/claim {memberId, nota}
async function claimHandler(req, res, ctx) {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const b = await readBody(req);
  const r = await claimCore(ctx.db, b.memberId, b.nota);
  return send(res, r.status, r.body);
}

// DELETE /api/receipts/<id> with JSON body {code}: owner deletes a nota.
// If it was already claimed, the claim is reversed: the stamps it added
// are removed and the member's cycle start is restored to its pre-claim
// value. Refused once the member has redeemed after that claim.
async function deleteHandler(req, res, ctx) {
  if (req.method !== 'DELETE') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req).catch(() => ({}));
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  const id = routeParam(req, 'id', 2);
  const i = db.receipts.findIndex(r => String(r.id).toLowerCase() === String(id).toLowerCase()
    || String(r.nota).toLowerCase() === String(id).toLowerCase());
  if (i < 0) return send(res, 404, { ok: false, error: 'Receipt not found.' });
  const r = db.receipts[i];
  if (r.status === 'used' && r.claimedBy != null) {
    const member = memberById(db, r.claimedBy);
    if (member) {
      // Once the member has redeemed after this claim, the card has moved
      // on to a new cycle and the claim can no longer be reversed cleanly.
      // Order is by redemption sequence (exact even within one
      // millisecond); rows without a seq fall back to timestamps.
      const redeemedAfter = db.redemptions.some(x => x.memberId === member.id
        && (x.seq != null
          ? x.seq > (r.claimRedemptionCount ?? 0)
          : r.claimedAt != null && new Date(x.createdAt).getTime() > new Date(r.claimedAt).getTime()));
      if (redeemedAfter) return send(res, 400, { ok: false, error: 'REDEEMED_AFTER_CLAIM' });
      member.stamps = Math.max(0, member.stamps - (r.claimStampsAdded || 0));
      member.savedRp = 0;
      member.cycleStart = r.claimCycleStart || member.cycleStart;
      log(db, `Receipt ${r.nota} was deleted and its claim was reversed for ${member.name}.`, member.id);
    }
  }
  db.receipts.splice(i, 1);
  if (r.status !== 'used') log(db, `Receipt ${r.nota} was deleted.`);
  await store.save(db);
  return send(res, 200, { ok: true });
}

module.exports = createHandler(async (req, res, ctx) => {
  const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean);
  const sub = parts.slice(2); // after 'api', 'receipts'
  if (sub.length === 1 && sub[0] === 'claim') return claimHandler(req, res, ctx);
  if (sub.length === 2 && sub[1] === 'claim') {
    // Legacy alias: POST /api/receipts/:id/claim — the id is the nota.
    if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
    const b = await readBody(req);
    const r = await claimCore(ctx.db, b.memberId, routeParam(req, 'id', 2));
    return send(res, r.status, r.body);
  }
  if (sub.length === 1) return deleteHandler(req, res, ctx);
  return send(res, 404, { ok: false, error: 'Not found.' });
});
