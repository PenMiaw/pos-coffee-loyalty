#!/bin/sh
# Access rule check — run before every deploy:
# Pen gives customers ONLY the Installable link. The Installable app must
# contain NO visible link, button, tab, or hint pointing to the Owner app.
# Fails if any of these appear in the Installable app's served files.
set -e
cd "$(dirname "$0")/.."
fail=0
if grep -r -i "owner app\|owner tab" apps/installable/public/ >/dev/null; then
  echo "FAIL: Installable app mentions an Owner app/tab"; fail=1
fi
if grep -E "log\([^)]*[Oo]wner|error: *'[^']*[Oo]wner" shop-api/server.js >/dev/null; then
  echo "FAIL: shop API user-visible strings mention Owner (activity feed / errors)"; fail=1
fi
if ! grep -q '<button id="tab-owner" class="hidden"' apps/installable/public/index.html; then
  echo "FAIL: Installable Owner tab button is not hidden in the static HTML"; fail=1
fi
if grep -q "owner must set\|owner sets one" apps/installable/public/index.html; then
  echo "FAIL: Installable app tells users about an Owner tab/app"; fail=1
fi
[ "$fail" = 1 ] && exit 1
echo "OK: Installable app has no visible link, button, tab, or hint to the Owner app."
