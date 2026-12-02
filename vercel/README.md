# POS COFFEE — Loyalty Server, Vercel version (free Hobby tier, no card)

A REAL server app, not a Muse artifact — rebuilt for **Vercel**, because
Vercel does **not** run long-lived Node servers. Each of the 3 original
services is now a Vercel project made of **serverless functions + static
files**. The original server apps in `../apps/` and `../shop-api/` are
**untouched** — this folder is a separate copy.

## The 3 Vercel projects (2 apps + 1 shared shop)

| Project | Folder | What it is | Live URL after deploy |
|---------|--------|-----------|----------------------|
| **shop-api** | `shop-api/` | Shared shop data — one API (`/api/*`) both apps talk to | `https://pos-coffee-shop-api.vercel.app` |
| **Installable** | `installable/` | Member + Cashier only, installable PWA on phones | `https://pos-coffee-loyalty-installable.vercel.app` |
| **Owner** | `owner/` | Member + Cashier + **Owner** tabs, all owner powers | `https://pos-coffee-loyalty-owner.vercel.app` |

- **Same design, untouched:** both apps serve byte-identical copies of the
  original `public/` design files — same look, colours, layout and themes.
  Nothing was redesigned.
- **Same rules, unchanged:** 1 stamp per full **Rp 40,000 in ONE receipt**,
  leftover never carries over, redeem only after **10 stamps**, no savings,
  no TRX-0000, member picks **Meal/Beverage when claiming**, money with
  commas and no `.00`, 4 languages (EN / ID / Mandarin with pinyin /
  Hokkien, ENG IND ZH HOK), cashier Daily/Monthly, sort by date, barcode
  scan, secret PIN-gated reset (type `RESET`).
- **Member registration is kept** in both apps — new members can sign up.
- **Access rule:** Pen gives customers **ONLY the Installable link**.
  The Installable app contains NO link, button, tab or hint to the Owner
  app (its Owner tab is hidden in the static HTML, and its messages never
  mention an owner). The Owner link is only for Pen. Behind the scenes
  both apps share the same shop data, so Pen sees everything customers do.
- Owner code default is `666666` — **Pen must change it herself** in the
  Owner app, and set a cashier PIN there first.

## ⚠️ Data persistence — read this first

The original server kept the shop in a JSON file (`data/shop.json`).
**That cannot work on Vercel**: serverless functions have an ephemeral,
per-instance filesystem, so a file would reset and would not be shared
between instances.

This version stores the shop in **`api/_store.js`** with two modes,
picked automatically:

1. **Vercel KV (persistent — the real one for a live shop).** If the
   shop-api project has a KV database attached, Vercel injects
   `KV_REST_API_URL` + `KV_REST_API_TOKEN` and the code uses it
   (plain `fetch`, no package, no credentials in the code). See
   "Add persistence" below — free tier, **no card**.
2. **In-memory fallback (NOT persistent).** If no KV is attached, the
   shop lives in the function's memory. It works for testing, but a cold
   start or a new instance resets the shop to empty. This is expected
   on serverless — it is not a bug.

Later step for a live shop: attach Vercel KV (or a free Vercel Postgres
/ Upstash database). No code change needed — the same code picks it up.

## Deploy on Vercel (free Hobby tier, no card) — Pen does this part

Vercel cannot be set up from inside Muse — it needs Pen's own sign-in.
About 10 minutes, all in the Vercel dashboard (vercel.com):

1. **Push this folder to GitHub** (the repo `PenMiaw/pos-coffee-loyalty`
   already exists — add the `vercel/` folder to it).
2. **Create the 3 projects** — in the Vercel dashboard, **Add New →
   Project → Import** the same repo 3 times, once per project. Each
   time set the **Root Directory** to that project's folder and leave
   everything else on the defaults (Framework Preset: Other, no build
   command, no card needed on the Hobby plan):
   - Project `pos-coffee-shop-api` — Root Directory `vercel/shop-api`
   - Project `pos-coffee-loyalty-installable` — Root Directory `vercel/installable`
   - Project `pos-coffee-loyalty-owner` — Root Directory `vercel/owner`
   Deploy the shop-api project **first**.
3. **Point the two apps at the shop API.** In each app project:
   **Settings → Environment Variables**, add
   `SHOP_API_URL` = `https://pos-coffee-shop-api.vercel.app`
   (no trailing slash), then **Redeploy** the app project.
4. **Add persistence (do this before going live).** In the shop-api
   project: **Storage → Create Database → KV**, accept the free tier,
   and connect it to the project. Vercel injects the KV env vars
   automatically — redeploy once and the shop is persistent.
5. **First run:** open the **Owner** link, sign in with code `666666`,
   **change the owner code**, and **set a cashier PIN**. Then share
   **only the Installable link** with cashier and customers.

## Files

```
vercel/
  README.md                  <- this file
  shop-api/
    vercel.json              <- / and /health -> /api/health
    package.json             <- zero dependencies
    api/
      _store.js              <- KV-or-memory shop store
      [...all].js            <- every /api/* route (ported from shop-api/server.js)
      health.js              <- /api/health
  installable/
    vercel.json / package.json
    api/[...path].js         <- /api/* proxy to SHOP_API_URL
    public/                  <- byte-identical copy of apps/installable/public
  owner/
    vercel.json / package.json
    api/[...path].js         <- /api/* proxy to SHOP_API_URL
    public/                  <- byte-identical copy of apps/owner/public
```

## Free-tier notes (honest)

- Vercel Hobby is free and needs **no card** for these projects.
- Serverless functions sleep when idle and wake on the next visit
  (first load can take a few seconds).
- Without KV attached, shop data resets on cold starts — attach KV
  before using it for real customers (step 4 above).
- The shop API answers on one shared key in KV, so all three projects
  always see the same shop.

## Verified locally (before deploy)

`node --check` passes on all functions; the full loop was tested
against the adapted code with a local harness (register → Rp 76,000
= +1 stamp with leftover gone → Rp 80,000 = +2 stamps → redeem
blocked under 10 → owner sets stamps → redeem works → shared state
identical in both apps). Not deployed to Vercel yet — that needs
Pen's sign-in.
