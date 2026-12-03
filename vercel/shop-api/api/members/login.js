// POS COFFEE — POST /api/members/login: member sign-in, name or member ID + PIN.
const { createHandler, send, readBody, memberById, pub } = require('../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const q = String(b.query || '').trim();
  const pin = String(b.pin || '');
  const member = /^POS-/i.test(q)
    ? memberById(db, q.toUpperCase())
    : db.members.find(x => x.name.toLowerCase() === q.toLowerCase());
  if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
  if (member.pin !== pin) return send(res, 403, { ok: false, error: 'Wrong PIN.' });
  return send(res, 200, { ok: true, member: pub(member),
    receipts: db.receipts.filter(r => r.memberId === member.id),
    redemptions: db.redemptions.filter(r => r.memberId === member.id) });
});
