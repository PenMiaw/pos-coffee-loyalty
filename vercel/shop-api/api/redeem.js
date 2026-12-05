// POS COFFEE — POST /api/redeem: redeem a full 10-stamp single card for
// the member's choice of a free Meal (French Fries) or a free Beverage
// (Blue Mist or Squeeze Mee — drink required), then restart the cycle:
// stamps 0, savedRp 0, cycleStart = now.
const { createHandler, send, readBody, memberById, pub, nextId, log, nowISO, freshCycleStart, DRINKS, store } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const member = memberById(db, String(b.memberId || ''));
  if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
  if (member.blocked) return send(res, 403, { ok: false, error: 'ACCOUNT_BLOCKED' });
  const choice = b.choice === 'meal' ? 'meal' : b.choice === 'beverage' ? 'beverage' : null;
  if (!choice) return send(res, 400, { ok: false, error: 'Choose Meal or Beverage.' });
  if (member.stamps < db.settings.redeemAt) {
    return send(res, 400, { ok: false, error: 'NOT_FULL' });
  }
  if (choice === 'beverage' && !DRINKS.includes(b.drink)) {
    return send(res, 400, { ok: false, error: 'DRINK_REQUIRED' });
  }
  const drink = choice === 'beverage' ? b.drink : null;
  const red = { id: nextId(db, 'redemption', 'RDM-'), memberId: member.id, choice, drink, createdAt: nowISO() };
  red.seq = db.counters.redemption; // monotonic order, used by the delete-reversal check
  db.redemptions.unshift(red);
  // New cycle: stamps reset and any saved remainder is cleared — nothing
  // is banked into the new card.
  member.stamps = 0;
  member.savedRp = 0;
  member.cycleStart = freshCycleStart(member.cycleStart);
  log(db, `${member.name} redeemed a free ${choice}${drink ? ' (' + drink + ')' : ''} (10 stamps).`, member.id);
  await store.save(db);
  return send(res, 200, { ok: true, member: pub(member), redemption: red });
});
