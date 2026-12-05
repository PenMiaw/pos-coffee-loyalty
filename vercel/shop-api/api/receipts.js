// POS COFFEE — POST /api/receipts: cashier registers a paid receipt
// (nota + total Rp). Cashier PIN gated. The nota itself is the receipt id;
// it must be unique (case-insensitive). Stamps are NOT added here — the
// member claims the receipt later, 1 stamp per full Rp 40,000.
const { createHandler, send, readBody, needCashierPin, log, fmtRp, nowISO, store } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const pin = needCashierPin(db, b); if (!pin.ok) return send(res, 403, pin);
  const nota = String(b.nota || '').trim();
  if (!nota) return send(res, 400, { ok: false, error: 'Nota is required.' });
  if (nota.length > 40) return send(res, 400, { ok: false, error: 'Nota is too long.' });
  if (db.receipts.some(r => String(r.nota).toLowerCase() === nota.toLowerCase())) {
    return send(res, 400, { ok: false, error: 'NOTA_EXISTS' });
  }
  const total = Math.floor(Number(b.total));
  if (!total || total <= 0) return send(res, 400, { ok: false, error: 'Total must be more than 0.' });
  if (total > 1000000000) return send(res, 400, { ok: false, error: 'Total is too large.' });
  // Who registered this nota (audit trail): prefer an explicit
  // cashierName in the body when it matches a cashier account whose PIN
  // matches, else the cashier the PIN matched, else 'Cashier'.
  let registeredBy = (pin.cashier && pin.cashier.name) || 'Cashier';
  const wanted = String(b.cashierName || '').trim();
  if (wanted) {
    const match = (db.cashiers || []).find(c =>
      c.name.toLowerCase() === wanted.toLowerCase() && String(c.pin) === String(b.pin || ''));
    if (match) registeredBy = match.name;
  }
  const receipt = { id: nota, nota, total, status: 'available', registeredBy,
    claimedBy: null, claimedAt: null, claimStampsAdded: 0, claimCycleStart: null, createdAt: nowISO() };
  db.receipts.unshift(receipt);
  log(db, `Receipt ${nota} registered: ${fmtRp(total)} (not claimed yet).`);
  await store.save(db);
  return send(res, 200, { ok: true, receipt, potentialStamps: Math.floor(total / db.settings.stampValue) });
});
