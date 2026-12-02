# POS COFFEE — Loyalty Server (standalone)

A REAL server app, not a Muse artifact. One shop server in the middle;
cashier phones and customer phones all open the same link — **no Muse
sign-in, no registration** — and share the same live shop data. A stamp
added on the cashier's phone shows up on the customer's phone right away.

## Two versions — SAME design, SAME shop data

One server, one shared design file (`public/index.html`) — the look, colours,
layout and themes are identical in both versions. Only the features differ.

| Version | URL | Tabs | For |
|---------|-----|------|-----|
| **Owner** | `/` or `/owner` | Member + Cashier + **Owner** | The shop owner — owner code, cashier PIN control, set stamps 0–10, expenses/profit, delete receipt (with claim reversal) |
| **Installable** | `/install` | Member + Cashier only (no Owner tab) | Cashier + customers — installable as a PWA on phones (Add to Home Screen), no Muse sign-in, no registration to use it |

- Both versions talk to the **same server and the same shop data** — a stamp added in the Installable shows up in the Owner version right away, and the other way round.
- **Member registration is kept** in both versions — new members can still sign up.
- Design rule: do not change the design again. Both versions share the one design file, so a design change would change both — keep it as it is.

## Rules (same as the current loyalty apps — unchanged)

- 1 stamp per full **Rp 40,000 in ONE receipt**; leftover never carries over
- Redeem only after **10 stamps** on a pass (Meal or Beverage)
- Member picks **Meal or Beverage when claiming** a receipt
- No savings, no TRX-0000, money with commas and no `.00`
- Languages: English, Indonesian, Mandarin (with pinyin), Hokkien (with romanisation)
- Cashier: Daily / Monthly selling, sort by date, barcode scan to find members
- Secret reset: PIN-gated, type `RESET` — wipes everything
- Owner only: cashier PIN control, set stamps 0–10, expenses/profit, delete receipt (with claim reversal)
- **Member registration is kept** — new members can still sign up
- Owner code default is `666666` — **change it yourself** in the Owner tab

## Run it on your own computer

```
node server.js
```

Then open `http://localhost:3000` on any phone on the same Wi-Fi
(use the computer's local IP, e.g. `http://192.168.1.5:3000`).

- **Owner version:** `http://localhost:3000/` or `http://localhost:3000/owner`
- **Installable version:** `http://localhost:3000/install` — open it in Chrome/Safari on the phone and use **Add to Home Screen** to install it like an app (no app store, no Muse sign-in)

No dependencies to install — Node 18+ only. Data lives in `data/shop.json`.

## Put it on free hosting (Render free tier) — Pen does this part

The server needs a home that is always on. Render cannot be set up
from inside Muse — it needs Pen's own Google/GitHub sign-in, so Pen
does these steps herself (about 5 minutes):

1. **Push this folder to GitHub**
   - Go to https://github.com/new — sign in with your own GitHub account
     (create one free if needed), name the repo `pos-coffee-loyalty`,
     click **Create repository**
   - Upload this whole folder (`server.js`, `package.json`, `render.yaml`,
     `Dockerfile`, `public/`) to that repo
2. **Create the free web service on Render**
   - Go to https://dashboard.render.com — sign in (Google or GitHub)
   - Click **New + → Web Service** → connect the `pos-coffee-loyalty` repo
   - Render reads `render.yaml` automatically: plan **Free**, start
     command `node server.js`. Click **Create Web Service**
   - Wait a minute for the first deploy, then Render shows a public URL
     like `https://pos-coffee-loyalty.onrender.com`
3. **Share the URLs with the cashier and customers** — everyone opens
   the same link, no sign-in. One service serves **both versions**:
   - **Owner:** `https://pos-coffee-loyalty.onrender.com/owner`
   - **Installable:** `https://pos-coffee-loyalty.onrender.com/install` (customers install this one)
   First: open the **Owner** version, sign in with code `666666`, and
   **change the owner code** and **set a cashier PIN**.

## ⚠️ Free-tier limits (honest notes)

- **Render free web services sleep after ~15 minutes with no traffic**
  and take ~30–60 seconds to wake up on the first visit. That is
  normal on the free plan.
- **Free disks are ephemeral**: `data/shop.json` resets if Render
  restarts or redeploys the service. For a real shop, back up
  `data/shop.json` regularly, or later move the store to a free
  Postgres database (Render/Neon free tier).
- **This is a small-shop app, not bank-grade security.** The cashier PIN
  and owner code are simple shared secrets sent over HTTPS. Do not
  expose it on the open internet with the default owner code `666666`.

## API (for reference)

- `GET /api/info` — shop info (public)
- `GET /api/state` — members, receipts, redemptions, activity (shared live view)
- `POST /api/members/register` — `{name, phone?}` → new member `POS-000001…`
- `GET /api/members/:id` — member + receipts + redemptions
- `POST /api/receipts` — `{pin, memberId, total, nota?}` (cashier PIN)
- `POST /api/receipts/:id/claim` — `{passType: meal|beverage}`
- `POST /api/redeem` — `{memberId, passType}`
- `GET /api/sales?pin=` — Daily / Monthly totals
- `POST /api/reset` — `{pin, confirm:"RESET"}`
- `POST /api/owner/login|change-code|cashier-pin|set-stamps|expenses`
- `GET /api/owner/dashboard?code=`
- `DELETE /api/receipts/:id` — `{code}` (owner; reverses claimed stamps)
