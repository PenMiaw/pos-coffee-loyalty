// POS COFFEE — GET /api/state: full shared state (what every phone sees live).
const { createHandler, send, pub } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const url = new URL(req.url, 'http://x');
  const q = (url.searchParams.get('search') || '').toLowerCase();
  let members = db.members.slice().sort((a, b) => a.name.localeCompare(b.name));
  if (q) members = members.filter(x => x.name.toLowerCase().includes(q) || x.id.toLowerCase().includes(q) || (x.phone || '').includes(q));
  const sort = url.searchParams.get('sort') || 'newest';
  const byDate = (a, b) => sort === 'oldest' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt);
  return send(res, 200, { ok: true, members: members.map(pub),
    receipts: db.receipts.slice().sort(byDate),
    redemptions: db.redemptions.slice().sort(byDate),
    activity: db.activity.slice(0, 100),
    settings: { shopName: db.settings.shopName, stampValue: db.settings.stampValue, redeemAt: db.settings.redeemAt } });
});
