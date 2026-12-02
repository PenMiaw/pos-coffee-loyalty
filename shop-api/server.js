// POS COFFEE — SHARED SHOP DATA SERVICE (one shop store for BOTH apps).
// This is the one place the loyalty data lives. The two apps
// (apps/installable and apps/owner) are separate apps with their own
// links, but they both talk to THIS service, so they always see the
// same members, stamps, receipts and redemptions.
// Node.js built-in http only, no dependencies. Data: data/shop.json.
// Run:  node server.js        (PORT env or 3100)

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3100;
const DATA_FILE = path.join(__dirname, 'data', 'shop.json');

const STAMP_VALUE = 40000;   // 1 stamp per full Rp 40,000 in ONE receipt
const REDEEM_AT = 10;        // redeem only after 10 stamps on a pass
const DEFAULT_OWNER_CODE = '666666'; // owner MUST change this herself

// ---------- store ----------
function freshState() {
  return {
    settings: { shopName: 'POS COFFEE', stampValue: STAMP_VALUE, redeemAt: REDEEM_AT,
                ownerCode: DEFAULT_OWNER_CODE, cashierPin: null, cashierPinSet: false },
    members: [],        // {id, name, phone, joinedAt, mealStamps, bevStamps}
    receipts: [],       // {id, nota, memberId, total, passType, stamps, claimed, createdAt}
    redemptions: [],    // {id, memberId, passType, createdAt}
    expenses: [],       // {id, label, amount, createdAt}
    activity: [],       // {id, text, createdAt}
    counters: { member: 0, receipt: 0, redemption: 0, expense: 0, activity: 0 },
  };
}
function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { const s = freshState(); save(s); return s; }
}
function save(s) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE + '.tmp', JSON.stringify(s, null, 2));
  fs.renameSync(DATA_FILE + '.tmp', DATA_FILE);
}
let db = load();

const fmtRp = n => 'Rp ' + Number(n || 0).toLocaleString('en-US'); // commas, no .00
const nowISO = () => new Date().toISOString();
const nextId = (kind, prefix) => { db.counters[kind] += 1; return prefix + String(db.counters[kind]).padStart(6, '0'); };
function log(text) { db.activity.unshift({ id: nextId('activity', 'ACT-'), text, createdAt: nowISO() }); }
function memberById(id) { return db.members.find(m => m.id === id); }

// ---------- helpers ----------
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}
function needCashierPin(body) {
  if (!db.settings.cashierPinSet) return { ok: false, error: 'Cashier PIN not set yet — please ask the shop to set one first.' };
  if (body.pin !== db.settings.cashierPin) return { ok: false, error: 'Wrong cashier PIN.' };
  return { ok: true };
}
function needOwner(body) {
  if (body.code !== db.settings.ownerCode) return { ok: false, error: 'Wrong code.' };
  return { ok: true };
}

// ---------- API ----------
async function api(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;

  // Public shop info (no secrets)
  if (m === 'GET' && p === '/api/info') {
    return send(res, 200, { ok: true, shopName: db.settings.shopName,
      stampValue: db.settings.stampValue, redeemAt: db.settings.redeemAt,
      cashierPinSet: db.settings.cashierPinSet, memberCount: db.members.length });
  }
  // Full shared state (what every phone sees live)
  if (m === 'GET' && p === '/api/state') {
    const q = (url.searchParams.get('search') || '').toLowerCase();
    let members = db.members.slice().sort((a, b) => a.name.localeCompare(b.name));
    if (q) members = members.filter(x => x.name.toLowerCase().includes(q) || x.id.toLowerCase().includes(q) || (x.phone || '').includes(q));
    const sort = url.searchParams.get('sort') || 'newest';
    const byDate = (a, b) => sort === 'oldest' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt);
    return send(res, 200, { ok: true, members,
      receipts: db.receipts.slice().sort(byDate),
      redemptions: db.redemptions.slice().sort(byDate),
      activity: db.activity.slice(0, 100),
      settings: { shopName: db.settings.shopName, stampValue: db.settings.stampValue, redeemAt: db.settings.redeemAt } });
  }

  // --- Member registration (KEPT — new members must be able to sign up) ---
  if (m === 'POST' && p === '/api/members/register') {
    const b = await readBody(req);
    const name = String(b.name || '').trim();
    if (!name) return send(res, 400, { ok: false, error: 'Name is required.' });
    const member = { id: nextId('member', 'POS-'), name, phone: String(b.phone || '').trim(),
      joinedAt: nowISO(), mealStamps: 0, bevStamps: 0 };
    db.members.push(member);
    log(`${name} (${member.id}) registered.`);
    save(db);
    return send(res, 200, { ok: true, member });
  }
  // Member lookup by id / name / phone (also used by barcode scan)
  if (m === 'GET' && p.startsWith('/api/members/')) {
    const id = decodeURIComponent(p.split('/')[3] || '');
    const member = memberById(id);
    if (!member) return send(res, 404, { ok: false, error: 'Member not found.' });
    return send(res, 200, { ok: true, member,
      receipts: db.receipts.filter(r => r.memberId === id),
      redemptions: db.redemptions.filter(r => r.memberId === id) });
  }

  // --- Cashier: register a paid receipt (PIN-gated once a PIN exists) ---
  if (m === 'POST' && p === '/api/receipts') {
    const b = await readBody(req);
    const pin = needCashierPin(b); if (!pin.ok) return send(res, 403, pin);
    const member = memberById(String(b.memberId || ''));
    if (!member) return send(res, 400, { ok: false, error: 'Member not found.' });
    const total = Math.floor(Number(b.total));
    if (!total || total <= 0) return send(res, 400, { ok: false, error: 'Total must be more than 0.' });
    if (total > 100000000) return send(res, 400, { ok: false, error: 'Total is too large.' });
    const receipt = { id: nextId('receipt', 'TRX-'), nota: String(b.nota || '').trim() || null,
      memberId: member.id, total, passType: null, stamps: 0, claimed: false, createdAt: nowISO() };
    db.receipts.unshift(receipt);
    log(`Receipt ${receipt.id} registered for ${member.name}: ${fmtRp(total)} (not claimed yet).`);
    save(db);
    return send(res, 200, { ok: true, receipt, potentialStamps: Math.floor(total / db.settings.stampValue) });
  }
  // --- Member claims a receipt, choosing Meal or Beverage ---
  if (m === 'POST' && /^\/api\/receipts\/[^/]+\/claim$/.test(p)) {
    const b = await readBody(req);
    const receipt = db.receipts.find(r => r.id === p.split('/')[3]);
    if (!receipt) return send(res, 404, { ok: false, error: 'Receipt not found.' });
    if (receipt.claimed) return send(res, 400, { ok: false, error: 'Receipt already claimed.' });
    const passType = b.passType === 'meal' ? 'meal' : b.passType === 'beverage' ? 'beverage' : null;
    if (!passType) return send(res, 400, { ok: false, error: 'Choose Meal or Beverage.' });
    const stamps = Math.floor(receipt.total / db.settings.stampValue); // leftover NEVER carries over
    const member = memberById(receipt.memberId);
    if (passType === 'meal') member.mealStamps += stamps; else member.bevStamps += stamps;
    receipt.claimed = true; receipt.passType = passType; receipt.stamps = stamps;
    const leftover = receipt.total - stamps * db.settings.stampValue;
    log(`${member.name} claimed ${receipt.id} (${fmtRp(receipt.total)}) as ${passType}: +${stamps} stamp${stamps === 1 ? '' : 's'}${leftover ? `, ${fmtRp(leftover)} leftover does not carry over` : ''}.`);
    save(db);
    return send(res, 200, { ok: true, receipt, member, stamps, leftover,
      warnWaste: stamps === 0 });
  }
  // --- Redeem: only after 10 stamps on that pass ---
  if (m === 'POST' && p === '/api/redeem') {
    const b = await readBody(req);
    const member = memberById(String(b.memberId || ''));
    if (!member) return send(res, 400, { ok: false, error: 'Member not found.' });
    const passType = b.passType === 'meal' ? 'meal' : b.passType === 'beverage' ? 'beverage' : null;
    if (!passType) return send(res, 400, { ok: false, error: 'Choose Meal or Beverage.' });
    const have = passType === 'meal' ? member.mealStamps : member.bevStamps;
    if (have < db.settings.redeemAt) return send(res, 400, { ok: false, error: `Need ${db.settings.redeemAt} stamps to redeem. You have ${have}.` });
    if (passType === 'meal') member.mealStamps -= db.settings.redeemAt; else member.bevStamps -= db.settings.redeemAt;
    const red = { id: nextId('redemption', 'RDM-'), memberId: member.id, passType, createdAt: nowISO() };
    db.redemptions.unshift(red);
    log(`${member.name} redeemed a free ${passType} (10 stamps).`);
    save(db);
    return send(res, 200, { ok: true, redemption: red, member });
  }
  // --- Cashier Daily / Monthly selling ---
  if (m === 'GET' && p === '/api/sales') {
    const pin = url.searchParams.get('pin') || '';
    if (db.settings.cashierPinSet && pin !== db.settings.cashierPin) return send(res, 403, { ok: false, error: 'Wrong cashier PIN.' });
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const daily = db.receipts.filter(r => r.createdAt.slice(0, 10) === today);
    const monthly = db.receipts.filter(r => r.createdAt.slice(0, 7) === month);
    const sum = a => a.reduce((s, r) => s + r.total, 0);
    return send(res, 200, { ok: true,
      daily: { count: daily.length, total: sum(daily) },
      monthly: { count: monthly.length, total: sum(monthly) } });
  }
  // --- Secret reset: PIN-gated, must type RESET ---
  if (m === 'POST' && p === '/api/reset') {
    const b = await readBody(req);
    const pin = needCashierPin(b); if (!pin.ok) return send(res, 403, pin);
    if (String(b.confirm || '') !== 'RESET') return send(res, 400, { ok: false, error: 'Type RESET to confirm.' });
    const ownerCode = db.settings.ownerCode;
    db = freshState();
    db.settings.ownerCode = ownerCode; // owner code survives a reset
    save(db);
    return send(res, 200, { ok: true, message: 'App reset to a fresh start.' });
  }

  // --- Owner ---
  if (m === 'POST' && p === '/api/owner/login') {
    const b = await readBody(req);
    const o = needOwner(b); if (!o.ok) return send(res, 403, o);
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && p === '/api/owner/cashier-pin') {
    const b = await readBody(req);
    const o = needOwner(b); if (!o.ok) return send(res, 403, o);
    if (!/^\d{4,8}$/.test(String(b.pin || ''))) return send(res, 400, { ok: false, error: 'PIN must be 4–8 digits.' });
    db.settings.cashierPin = String(b.pin); db.settings.cashierPinSet = true;
    log('Cashier PIN was set.'); save(db);
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && p === '/api/owner/change-code') {
    const b = await readBody(req);
    const o = needOwner(b); if (!o.ok) return send(res, 403, o);
    if (!/^\d{4,8}$/.test(String(b.newCode || ''))) return send(res, 400, { ok: false, error: 'New code must be 4–8 digits.' });
    db.settings.ownerCode = String(b.newCode); save(db);
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && p === '/api/owner/set-stamps') {
    const b = await readBody(req);
    const o = needOwner(b); if (!o.ok) return send(res, 403, o);
    const member = memberById(String(b.memberId || ''));
    if (!member) return send(res, 400, { ok: false, error: 'Member not found.' });
    const n = Math.floor(Number(b.stamps));
    if (isNaN(n) || n < 0 || n > 10) return send(res, 400, { ok: false, error: 'Stamps must be 0–10.' });
    if (b.passType === 'meal') member.mealStamps = n; else if (b.passType === 'beverage') member.bevStamps = n;
    else return send(res, 400, { ok: false, error: 'Choose Meal or Beverage.' });
    log(`${member.name}'s ${b.passType} stamps were set to ${n}.`); save(db);
    return send(res, 200, { ok: true, member });
  }
  if (m === 'POST' && p === '/api/owner/expenses') {
    const b = await readBody(req);
    const o = needOwner(b); if (!o.ok) return send(res, 403, o);
    const amount = Math.floor(Number(b.amount));
    if (!amount || amount <= 0) return send(res, 400, { ok: false, error: 'Amount must be more than 0.' });
    const ex = { id: nextId('expense', 'EXP-'), label: String(b.label || 'Expense').trim(), amount, createdAt: nowISO() };
    db.expenses.unshift(ex); log(`Expense added — ${ex.label}: ${fmtRp(amount)}.`); save(db);
    return send(res, 200, { ok: true, expense: ex });
  }
  if (m === 'GET' && p === '/api/owner/dashboard') {
    const code = url.searchParams.get('code') || '';
    if (code !== db.settings.ownerCode) return send(res, 403, { ok: false, error: 'Wrong code.' });
    const income = db.receipts.reduce((s, r) => s + r.total, 0);
    const out = db.expenses.reduce((s, e) => s + e.amount, 0);
    return send(res, 200, { ok: true, income, expenses: out, profit: income - out,
      expensesList: db.expenses.slice(0, 50) });
  }
  if (m === 'DELETE' && p.startsWith('/api/receipts/')) {
    const b = await readBody(req).catch(() => ({}));
    const o = needOwner(b); if (!o.ok) return send(res, 403, o);
    const id = p.split('/')[3];
    const i = db.receipts.findIndex(r => r.id === id);
    if (i < 0) return send(res, 404, { ok: false, error: 'Receipt not found.' });
    const r = db.receipts[i];
    if (r.claimed) { // claim reversal
      const member = memberById(r.memberId);
      if (member) { if (r.passType === 'meal') member.mealStamps = Math.max(0, member.mealStamps - r.stamps);
                    else member.bevStamps = Math.max(0, member.bevStamps - r.stamps); }
    }
    db.receipts.splice(i, 1);
    log(`Receipt ${id} was deleted${r.claimed ? ' and its stamps were reversed' : ''}.`); save(db);
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { ok: false, error: 'Not found.' });
}


// API only — no static files here. The two apps serve their own clients
// and proxy /api/* here. A GET on / just proves the service is alive.
const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE', 'Access-Control-Allow-Headers': 'Content-Type' }); return res.end(); }
  if (req.url === '/' || req.url === '/health') return send(res, 200, { ok: true, service: 'pos-coffee-shop-api', shopName: db.settings.shopName });
  if (req.url.startsWith('/api/')) return api(req, res).catch(e => send(res, 500, { ok: false, error: String(e.message || e) }));
  return send(res, 404, { ok: false, error: 'Not found.' });
});
server.listen(PORT, () => console.log(`POS COFFEE shop API running on http://localhost:${PORT}`));
