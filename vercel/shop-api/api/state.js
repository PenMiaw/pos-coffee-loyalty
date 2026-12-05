// POS COFFEE — GET /api/state: full shared state (what every phone sees live).
// Single-card members, sorted name asc unless sort=newest/oldest (by
// joinedAt); receipts with claiming member resolved, sorted by sort
// (newest by default).
const { createHandler, send, memberSummary, receiptPub, redemptionPub } = require('./_helpers');

module.exports = createHandler(async (req, res, ctx) => {
  if (req.method !== 'GET') return send(res, 404, { ok: false, error: 'Not found.' });
  const db = ctx.db;
  const url = new URL(req.url, 'http://x');
  const q = (url.searchParams.get('search') || '').toLowerCase();
  const sort = url.searchParams.get('sort') || 'newest';
  let members = db.members.slice();
  if (q) members = members.filter(x => x.name.toLowerCase().includes(q) || x.id.toLowerCase().includes(q));
  if (sort === 'newest') members.sort((a, b) => b.joinedAt.localeCompare(a.joinedAt));
  else if (sort === 'oldest') members.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  else members.sort((a, b) => a.name.localeCompare(b.name));
  const byDate = (a, b) => sort === 'oldest' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt);
  // memberSummary (not pub): the Cashier desk member list needs createdAt
  // (joined date) — pub() has no createdAt, and fmtDate(undefined) used to
  // throw inside render(), freezing the Cashier desk (no toast, no All nota
  // refresh, no scan video). memberSummary carries createdAt + code + stamps.
  return send(res, 200, { ok: true, members: members.map(memberSummary),
    receipts: db.receipts.slice().sort(byDate).map(r => receiptPub(db, r)),
    redemptions: db.redemptions.slice().sort(byDate).map(r => redemptionPub(db, r)),
    expenses: db.expenses.slice().sort(byDate),
    activity: db.activity.slice(0, 100),
    settings: { shopName: db.settings.shopName, stampValue: db.settings.stampValue, redeemAt: db.settings.redeemAt } });
});
