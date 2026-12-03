// POS COFFEE — POST /api/owner/login: owner sign-in with the owner code.
const { createHandler, send, readBody, needOwner } = require('../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const o = needOwner(db, b); if (!o.ok) return send(res, 403, o);
  return send(res, 200, { ok: true });
});
