// POS COFFEE — shop data store for Vercel serverless functions.
// Same data shape as the original server version (data/shop.json).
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

const STAMP_VALUE = 40000;   // 1 stamp per full Rp 40,000 in ONE receipt
const REDEEM_AT = 10;        // redeem only after 10 stamps on a pass
const DEFAULT_OWNER_CODE = '666666'; // owner MUST change this herself
const KV_KEY = 'shop:state';

function freshState() {
  return {
    settings: { shopName: 'POS COFFEE', stampValue: STAMP_VALUE, redeemAt: REDEEM_AT,
                ownerCode: DEFAULT_OWNER_CODE, cashierPin: null, cashierPinSet: false },
    members: [],        // {id, name, pin (4-6 digits, never sent to clients), joinedAt, mealStamps, bevStamps}
    receipts: [],       // {id, nota, memberId, total, passType, stamps, claimed, createdAt}
    redemptions: [],    // {id, memberId, passType, createdAt}
    expenses: [],       // {id, label, amount, createdAt}
    activity: [],       // {id, text, createdAt}
    counters: { member: 0, receipt: 0, redemption: 0, expense: 0, activity: 0 },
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

async function load() {
  if (useKv) {
    const s = await kvGet();
    if (s) return s;
    const fresh = freshState();
    await kvSet(fresh);
    return fresh;
  }
  if (!mem) mem = freshState();
  return mem;
}

async function save(state) {
  if (useKv) { await kvSet(state); return; }
  mem = state;
}

module.exports = { freshState, load, save, isPersistent: () => useKv };
