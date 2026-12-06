#!/usr/bin/env bash
# One-shot Vercel deploy for kh-media-admin.
#
#   bash scripts/deploy-vercel.sh
#
# Steps: log in (browser opens once), link/create the project, push the two
# environment variables, deploy to production, print the https://…vercel.app URL.
# No secret is written to disk or to git.

set -euo pipefail
cd "$(dirname "$0")/.."

PEM_FILE="${1:-D:/AI/vocalstudio-backend/license_signing_key.pem}"
PROJECT="kh-media-admin"

vercel() { npx -y vercel@latest "$@"; }

if [ ! -f "$PEM_FILE" ]; then
  echo "Signing key not found: $PEM_FILE" >&2
  echo "Pass the path as the first argument: bash scripts/deploy-vercel.sh /path/to/key.pem" >&2
  exit 1
fi

echo "== 1/5 log in (a browser tab opens; press “Confirm” there) =="
vercel whoami >/dev/null 2>&1 || vercel login

echo "== 2/5 link this folder to the Vercel project '$PROJECT' =="
if [ ! -f .vercel/project.json ]; then
  vercel link -y
fi

echo "== 3/5 environment variables =="
if [ -n "${ADMIN_PASSWORD:-}" ]; then
  PW="$ADMIN_PASSWORD"
  echo "   using ADMIN_PASSWORD from the environment"
else
  read -rsp "ADMIN_PASSWORD to use on the phone: " PW; echo
fi
if [ -z "${PW:-}" ]; then echo "Refusing to continue with an empty password." >&2; exit 1; fi

vercel env add ADMIN_PASSWORD -e production,preview --value "$PW" --force >/dev/null
PEM_ONE_LINE="$(tr -d '\r' < "$PEM_FILE")"
vercel env add LICENSE_SIGNING_KEY -e production,preview --value "$PEM_ONE_LINE" --force >/dev/null
unset PEM_ONE_LINE
echo "   ADMIN_PASSWORD + LICENSE_SIGNING_KEY set for production and preview"

echo "== 4/5 production deploy =="
vercel --prod 2>&1 | tee /tmp/vercel-deploy.log

echo
echo "== 5/5 health check =="
URL="$(grep -Eo 'https://[a-z0-9.-]+\.vercel\.app' /tmp/vercel-deploy.log | tail -1 || true)"
if [ -z "$URL" ]; then
  echo "Could not read the URL from the log; open https://vercel.com/dashboard and copy it." >&2
  exit 1
fi
echo "Phone link:            $URL"
echo "Readiness endpoint:    $URL/api/health"
echo
curl -s "$URL/api/health" || true
echo
echo "Expect: {\"ok\":true,\"ready\":true,\"passwordConfigured\":true,\"signingKey\":\"ok\"}"
echo "If ready is false: the env vars landed on the wrong environment — rerun this script."
