// POS COFFEE — shop data store for Vercel serverless functions.
// SINGLE-CARD MODEL (same as the Space Owner app):
//   Member:    {id:"POS-000001", name, pin (never sent to clients), joinedAt,
//               stamps (0-10, single number), cycleStart (ISO), savedRp: 0}
//   Cashier:   {id:"CSH-000001", name, pin (never sent to clients),
//               blocked:false, createdAt}
//               Named cashier accounts (audit trail: who registered each
//               nota). The old shared cashier PIN still works as a
//               'Cashier' account (see the migration below).
//   Receipt:   {id, nota, total, status:"available"|"used", registeredBy
//               (cashier name, or null on old receipts), claimedBy (POS code
//               or null), claimedAt, claimStampsAdded, claimCycleStart, createdAt}
//              id = the nota as typed; nota matched case-insensitively.
//   Redemption:{id, memberId, choice:"meal"|"beverage", drink, createdAt}
//   Expense:   {id, label, amount, createdAt}
//   Activity:  {id, text, createdAt} (+ memberId on new rows)
//   Settings:  {shopName, stampValue:40000, redeemAt:10, ownerCode:"666666",
//               cashierPin (null until the owner sets one), cashierPinSet:false}
// No mealStamps/bevStamps, no passType, no TRX-0000 seeding, no savings.
// Zero dependencies.
//
// TWO MODES, picked automatically:
//   1) Vercel KV (persistent, the real one): if the Vercel project has a KV
//      database attached, Vercel injects KV_REST_API_URL + KV_REST_API_TOKEN.
//      We talk to it with plain fetch (Upstash REST API) — no package needed.
//      One key holds the whole shop: "shop:state".
//   2) In-memory fallback (NO persistence): if no KV env vars are set, the
//      shop lives in the function's memory. It works fine for testing and
//      demos, but a cold start or a new serverless instance resets the shop
//      to empty. THIS IS EXPECTED on serverless — the JSON file store of the
//      original server version cannot persist on Vercel either (the
//      filesystem is ephemeral and not shared between instances).
//      For a live shop, attach a free Vercel KV database (Vercel dashboard
//      -> Storage -> Create Database -> KV, Hobby/free tier, no card) and
//      redeploy. No code change needed — the same code picks it up.
//
// NOTE: saves are load-modify-save of the whole shop. Two requests at the
// exact same moment can overwrite each other. For a small coffee shop this
// is fine; it is the same behaviour the file-based server had.
//
// MIGRATION: load() converts the old two-pass shape to the single-card
// shape ONCE, the first time it is seen, and saves the converted state
// back. Old shape: members with mealStamps/bevStamps, receipts
// {id:"TRX-000001", nota, memberId, total, passType, stamps, claimed},
// redemptions {passType}. Converted: member.stamps =
// min(10, mealStamps + bevStamps), cycleStart = joinedAt; receipt.nota =
// nota || id, receipt.id = nota || id, status = claimed ? "used" :
// "available", claimedBy = claimed ? memberId : null; redemption.choice =
// passType, drink = null. Every member, receipt, redemption, expense and
// activity row is preserved, and settings (ownerCode, cashierPin,
// cashierPinSet) are kept exactly. The migration is idempotent: once
// converted, no old-shape fields remain, so a second load changes nothing.

const STAMP_VALUE = 40000;   // 1 stamp per full Rp 40,000 in ONE receipt
const REDEEM_AT = 10;        // redeem only after 10 stamps on the single card
const DEFAULT_OWNER_CODE = '666666'; // owner MUST change this herself
const KV_KEY = 'shop:state';

function freshState() {
  return {
    settings: { shopName: 'POS COFFEE', stampValue: STAMP_VALUE, redeemAt: REDEEM_AT,
                ownerCode: DEFAULT_OWNER_CODE, cashierPin: null, cashierPinSet: false },
    members: [],        // {id, name, pin (4-6 digits, never sent to clients), joinedAt, stamps, cycleStart, savedRp:0}
    cashiers: [],       // {id:"CSH-000001", name, pin (4-6 digits, never sent to clients), blocked:false, createdAt}
    receipts: [],       // {id, nota, total, status, registeredBy (cashier name or null), claimedBy, claimedAt, claimStampsAdded, claimCycleStart, createdAt}
    redemptions: [],    // {id, memberId, choice, drink, createdAt}
    expenses: [],       // {id, label, amount, createdAt}
    activity: [],       // {id, text, createdAt}
    counters: { member: 0, cashier: 0, receipt: 0, redemption: 0, expense: 0, activity: 0 },
  };
}

const useKv = Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
let mem = null; // in-memory fallback

async function kvGet() {
  const url = process.env.KV_REST_API_URL.replace(/\/+$/, '') + '/get/' + encodeURIComponent(KV_KEY);
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + process.env.KV_REST_API_TOKEN } });
  if (!r.ok) throw new Error('KV read failed: HTTP ' + r.status);
  const j = await r.json();
  if (j.result == null) return null;
  return JSON.parse(j.result);
}

async function kvSet(state) {
  const url = process.env.KV_REST_API_URL.replace(/\/+$/, '') + '/set/' + encodeURIComponent(KV_KEY);
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + process.env.KV_REST_API_TOKEN },
    body: JSON.stringify(state),
  });
  if (!r.ok) throw new Error('KV write failed: HTTP ' + r.status);
}

function isOldShape(s) {
  if (!s || typeof s !== 'object') return false;
  if (Array.isArray(s.members) && s.members.some(m => m && ('mealStamps' in m || 'bevStamps' in m))) return true;
  if (Array.isArray(s.receipts) && s.receipts.some(r => r && ('claimed' in r || 'passType' in r || 'memberId' in r))) return true;
  if (Array.isArray(s.redemptions) && s.redemptions.some(r => r && 'passType' in r)) return true;
  return false;
}

// One-time, idempotent conversion of the old two-pass shape to the
// single-card shape. Preserves every row and the settings exactly.
function migrate(s) {
  if (!isOldShape(s)) return s;
  const state = {
    settings: {
      shopName: (s.settings && s.settings.shopName) || 'POS COFFEE',
      stampValue: (s.settings && s.settings.stampValue) || STAMP_VALUE,
      redeemAt: (s.settings && s.settings.redeemAt) || REDEEM_AT,
      ownerCode: (s.settings && s.settings.ownerCode) || DEFAULT_OWNER_CODE,
      cashierPin: (s.settings && 'cashierPin' in s.settings) ? s.settings.cashierPin : null,
      cashierPinSet: Boolean(s.settings && s.settings.cashierPinSet),
    },
    members: [],
    cashiers: [],
    receipts: [],
    redemptions: [],
    expenses: Array.isArray(s.expenses) ? s.expenses : [],
    activity: Array.isArray(s.activity) ? s.activity : [],
    counters: Object.assign({ member: 0, cashier: 0, receipt: 0, redemption: 0, expense: 0, activity: 0 },
      (s.counters && typeof s.counters === 'object') ? s.counters : {}),
  };
  // Members: single stamps number, cycle starts at registration.
  for (const m of (Array.isArray(s.members) ? s.members : [])) {
    if (!m || typeof m !== 'object') continue;
    const joinedAt = m.joinedAt || m.createdAt || new Date().toISOString();
    const stamps = Math.min(REDEEM_AT, Math.max(0,
      (Number(m.stamps) || 0) + (Number(m.mealStamps) || 0) + (Number(m.bevStamps) || 0)));
    state.members.push({
      id: m.id, name: m.name, pin: m.pin, joinedAt,
      stamps, blocked: Boolean(m.blocked), cycleStart: m.cycleStart || joinedAt, savedRp: 0,
    });
  }
  // Receipts: id becomes the nota; claimed state becomes status/claimedBy.
  for (const r of (Array.isArray(s.receipts) ? s.receipts : [])) {
    if (!r || typeof r !== 'object') continue;
    const nota = (r.nota != null && String(r.nota).trim() !== '') ? String(r.nota) : String(r.id);
    const claimed = Boolean(r.claimed) || r.status === 'used';
    state.receipts.push({
      id: nota, nota, total: Number(r.total) || 0,
      status: claimed ? 'used' : 'available',
      registeredBy: r.registeredBy || null,
      claimedBy: claimed ? (r.claimedBy || r.memberId || null) : null,
      claimedAt: r.claimedAt || null,
      claimStampsAdded: claimed ? (Number(r.claimStampsAdded ?? r.stamps) || 0) : 0,
      claimCycleStart: r.claimCycleStart || null,
      createdAt: r.createdAt || new Date().toISOString(),
    });
  }
  // Redemptions: passType becomes choice; no drink was recorded.
  for (const r of (Array.isArray(s.redemptions) ? s.redemptions : [])) {
    if (!r || typeof r !== 'object') continue;
    state.redemptions.push({
      id: r.id, memberId: r.memberId,
      choice: r.choice || r.passType || 'meal',
      drink: r.drink || null,
      createdAt: r.createdAt || new Date().toISOString(),
    });
  }
  // Cashiers: keep any accounts already present. If the legacy shared
  // cashier PIN is set and no cashier accounts exist yet, the shared PIN
  // becomes one 'Cashier' account, so the old PIN keeps working and the
  // owner is never locked out.
  for (const c of (Array.isArray(s.cashiers) ? s.cashiers : [])) {
    if (!c || typeof c !== 'object') continue;
    state.cashiers.push({
      id: c.id, name: c.name, pin: c.pin, blocked: Boolean(c.blocked),
      createdAt: c.createdAt || new Date().toISOString(),
    });
  }
  if (state.settings.cashierPinSet && state.cashiers.length === 0) {
    state.cashiers.push({ id: 'CSH-000001', name: 'Cashier',
      pin: state.settings.cashierPin, blocked: false, createdAt: new Date().toISOString() });
  }
  // Keep the cashier counter ahead of every CSH code already in use, so
  // the next cashier never reuses an id.
  let maxCashierSeq = state.counters.cashier || 0;
  for (const c of state.cashiers) {
    const n = /^CSH-(\d+)$/.exec(String(c.id || ''));
    if (n) maxCashierSeq = Math.max(maxCashierSeq, parseInt(n[1], 10));
  }
  state.counters.cashier = maxCashierSeq;
  // Keep the member counter ahead of every code already in use, so the
  // next registration never reuses a POS code.
  let maxSeq = state.counters.member || 0;
  for (const m of state.members) {
    const n = /^POS-(\d+)$/.exec(String(m.id || ''));
    if (n) maxSeq = Math.max(maxSeq, parseInt(n[1], 10));
  }
  state.counters.member = maxSeq;
  return state;
}

// Normalizes a current-shape state that predates cashier accounts:
// guarantees db.cashiers is an array and counters.cashier is a number,
// creates the legacy 'Cashier' account when the shared PIN is set and no
// accounts exist yet, and drops any stale cashierBlocked flag left over
// from the short-lived block design (cashiers are never blocked).
// Returns true when it changed anything (caller saves the state back).
function normalizeCashiers(s) {
  if (!s || typeof s !== 'object') return false;
  let changed = false;
  if (!Array.isArray(s.cashiers)) { s.cashiers = []; changed = true; }
  for (const c of s.cashiers) {
    if (c && typeof c === 'object' && typeof c.blocked !== 'boolean') { c.blocked = false; changed = true; }
  }
  if (!s.counters || typeof s.counters !== 'object') { s.counters = {}; changed = true; }
  if (typeof s.counters.cashier !== 'number') {
    let maxSeq = 0;
    for (const c of s.cashiers) {
      const n = /^CSH-(\d+)$/.exec(String(c.id || ''));
      if (n) maxSeq = Math.max(maxSeq, parseInt(n[1], 10));
    }
    s.counters.cashier = maxSeq; changed = true;
  }
  if (s.settings && s.settings.cashierPinSet && s.cashiers.length === 0) {
    s.cashiers.push({ id: 'CSH-000001', name: 'Cashier',
      pin: s.settings.cashierPin, blocked: false, createdAt: new Date().toISOString() });
    s.counters.cashier = Math.max(s.counters.cashier, 1);
    changed = true;
  }
  if (s.settings && 'cashierBlocked' in s.settings) { delete s.settings.cashierBlocked; changed = true; }
  return changed;
}

async function load() {
  if (useKv) {
    const s = await kvGet();
    if (s) {
      if (isOldShape(s)) { const migrated = migrate(s); await kvSet(migrated); return migrated; }
      if (normalizeCashiers(s)) await kvSet(s);
      return s;
    }
    const fresh = freshState();
    await kvSet(fresh);
    return fresh;
  }
  if (!mem) mem = freshState();
  if (isOldShape(mem)) mem = migrate(mem);
  else normalizeCashiers(mem);
  return mem;
}

async function save(state) {
  if (useKv) { await kvSet(state); return; }
  mem = state;
}

module.exports = { freshState, load, save, migrate, isOldShape, normalizeCashiers, isPersistent: () => useKv };
