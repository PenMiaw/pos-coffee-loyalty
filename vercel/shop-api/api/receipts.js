// POS COFFEE — POST /api/receipts: cashier registers a paid receipt
// (PIN-gated once a cashier PIN exists). Stamps are NOT added here — the
// member claims the receipt later, choosing Meal or Beverage.
const { createHandler, send, readBody, needCashierPin, memberById, nextId, log, fmtRp, nowISO, store } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const pin = needCashierPin(db, b); if (!pin.ok) return send(res, 403, pin);
  const member = memberById(db, String(b.memberId || ''));
  if (!member) return send(res, 400, { ok: false, error: 'Member not found.' });
  const total = Math.floor(Number(b.total));
  if (!total || total <= 0) return send(res, 400, { ok: false, error: 'Total must be more than 0.' });
  if (total > 100000000) return send(res, 400, { ok: false, error: 'Total is too large.' });
  const receipt = { id: nextId(db, 'receipt', 'TRX-'), nota: String(b.nota || '').trim() || null,
    memberId: member.id, total, passType: null, stamps: 0, claimed: false, createdAt: nowISO() };
  db.receipts.unshift(receipt);
  log(db, `Receipt ${receipt.id} registered for ${member.name}: ${fmtRp(total)} (not claimed yet).`);
  await store.save(db);
  return send(res, 200, { ok: true, receipt, potentialStamps: Math.floor(total / db.settings.stampValue) });
});
