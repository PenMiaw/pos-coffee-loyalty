// POS COFFEE — POST /api/members/register: member registration WITH PIN.
// New member signs up with Name + PIN (4–6 digits); the PIN is stored
// server-side and never sent to any client.
const { createHandler, send, readBody, nextId, log, pub, nowISO, store } = require('../_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'POST') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const b = await readBody(req);
  const name = String(b.name || '').trim();
  if (!name) return send(res, 400, { ok: false, error: 'Name is required.' });
  if (!/^\d{4,6}$/.test(String(b.pin || ''))) return send(res, 400, { ok: false, error: 'PIN must be 4–6 digits.' });
  const member = { id: nextId(db, 'member', 'POS-'), name, pin: String(b.pin),
    joinedAt: nowISO(), mealStamps: 0, bevStamps: 0 };
  db.members.push(member);
  log(db, `${name} (${member.id}) registered.`);
  await store.save(db);
  return send(res, 200, { ok: true, member: pub(member) });
});
