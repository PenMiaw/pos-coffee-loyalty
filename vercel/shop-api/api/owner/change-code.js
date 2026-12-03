// POS COFFEE — POST /api/owner/change-code: owner changes the owner code (4–8 digits).
const { createHandler, send, readBody, needOwner, store } = require('../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  if (!/^\d{4,8}$/.test(String(b.newCode || ''))) return send(res, 400, { ok: false, error: 'New code must be 4–8 digits.' });
  db.settings.ownerCode = String(b.newCode); await store.save(db);
  return send(res, 200, { ok: true });
});
