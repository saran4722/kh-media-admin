#!/usr/bin/env bash
# Check a live deployment: page reachable, secrets armed, passwords enforced,
# and (optionally) mint one device-free key end-to-end.
#
#   bash scripts/verify-live.sh https://your-app.vercel.app
#   bash scripts/verify-live.sh https://your-app.vercel.app 'ADMIN_PASSWORD'   # also mints a real key
#
# Nothing is stored; the key printed at the end is real and can be activated.

set -uo pipefail
BASE="${1:-}"
PW="${2:-}"
if [ -z "$BASE" ]; then
  echo "usage: bash scripts/verify-live.sh https://<project>.vercel.app ['ADMIN_PASSWORD']" >&2
  exit 2
fi
BASE="${BASE%/}"

say() { printf '%-42s %s\n' "$1" "$2"; }

echo "== 1. page =="
page_code="$(curl -s -o /tmp/kh-page.html -w '%{http_code}' -m 20 "$BASE/")"
say "GET /" "HTTP $page_code"
grep -q "KH Media Studio — Admin" /tmp/kh-page.html && say "  title present" "yes" || say "  title present" "NO"
# Cloudflare tunnels answer with "X-Robots-Tag: none"; Vercel does not add one.
# What matters is that the page itself ships <meta name="robots"> with noindex.
if grep -q 'name="robots"' /tmp/kh-page.html; then
  say "  robots meta (noindex)" "yes"
elif curl -s -m 20 -D - -o /dev/null "$BASE/" | grep -qiE "x-robots-tag: *(noindex|none)"; then
  say "  robots meta (noindex)" "header only: $(curl -s -m 20 -D - -o /dev/null "$BASE/" | grep -oiE 'x-robots-tag: *(noindex|none)' | head -1)"
else
  say "  robots meta (noindex)" "NO"
fi

echo "== 2. readiness =="
health="$(curl -s -m 20 "$BASE/api/health")"
echo "   $health"
case "$health" in
  *'"ready":true'*) say "  ready" "yes" ;;
  *) say "  ready" "NO — env vars missing or signing key unusable" ;;
esac

echo "== 3. password is enforced =="
code="$(curl -s -o /dev/null -w '%{http_code}' -m 20 -X POST "$BASE/api/issue" \
  -H 'Content-Type: application/json' -d '{"password":"definitely-wrong","noDeviceId":true}')"
say "  POST /api/issue wrong password" "HTTP $code (want 401)"

if [ -z "$PW" ]; then
  echo "== 4. real key skipped (pass ADMIN_PASSWORD as the 2nd argument to mint one) =="
  exit 0
fi

echo "== 4. mint one device-free lifetime key =="
body="$(curl -s -m 30 -X POST "$BASE/api/issue" -H 'Content-Type: application/json' \
  -d "{\"password\":\"$PW\",\"noDeviceId\":true,\"kind\":\"unlimited\",\"count\":1}")"
if printf '%s' "$body" | grep -q '"ok":true'; then
  key="$(printf '%s' "$body" | grep -o 'VSPX-[A-Za-z0-9_-]*' | head -1)"
  say "  generated" "yes"
  say "  key length" "${#key}"
  say "  hwid in key payload" "$(printf '%s' "$body" | grep -o '"hwid":""' >/dev/null && echo 'none (device-free)')"
  echo
  echo "   $key"
  echo
  echo "   Paste that into KH Media Studio → it must activate on any computer."
else
  say "  generated" "NO"
  echo "   $body"
fi
