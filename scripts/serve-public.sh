#!/usr/bin/env bash
# Serve the admin dashboard on a public https URL from this PC — no Vercel,
# no account, usable on the phone within ~20 seconds.
#
#   ADMIN_PASSWORD='#@Ran148376' bash scripts/serve-public.sh
#
# Starts `npm start` on :3100 with the signing key from the local PEM, opens a
# Cloudflare quick tunnel, prints the https://….trycloudflare.com URL, and keeps
# running until you press Ctrl+C.
#
# Caveats: the URL is random and dies with this process (or when the PC sleeps).
# For a permanent address, deploy to Vercel instead (scripts/deploy-vercel.sh).

set -uo pipefail
cd "$(dirname "$0")/.."

PEM_FILE="${PEM_FILE:-D:/AI/vocalstudio-backend/license_signing_key.pem}"
PORT="${PORT:-3100}"
BIN="./cloudflared.exe"
case "$(uname -s)" in
  Darwin|Linux) BIN="./cloudflared" ;;
esac

if [ -z "${ADMIN_PASSWORD:-}" ]; then
  echo "Set ADMIN_PASSWORD first, e.g.:" >&2
  echo "  ADMIN_PASSWORD='your-password' bash scripts/serve-public.sh" >&2
  exit 1
fi
if [ ! -f "$PEM_FILE" ]; then
  echo "Signing key not found: $PEM_FILE (set PEM_FILE=/path/to/key.pem)" >&2
  exit 1
fi

if [ ! -x "$BIN" ]; then
  echo "== downloading cloudflared =="
  case "$(uname -s)" in
    Darwin) curl -sL -o cloudflared "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz" && tar -xzf cloudflared && rm -f cloudflared.tgz ;;
    Linux)  curl -sL -o cloudflared "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64" ;;
    *)      curl -sL -o cloudflared.exe "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" ;;
  esac
  chmod +x "$BIN"
fi

echo "== build =="
npm run build >/tmp/kh-build.log 2>&1 || { tail -20 /tmp/kh-build.log; exit 1; }
echo "   ok"

echo "== starting the server on :$PORT =="
for pid in $(netstat -ano 2>/dev/null | grep ":$PORT" | grep LISTENING | awk '{print $5}' | sort -u); do
  taskkill //PID "$pid" //F >/dev/null 2>&1 || true
done
export LICENSE_SIGNING_KEY="$(tr -d '\r' < "$PEM_FILE")"
PORT="$PORT" npm start > /tmp/kh-server.log 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null' EXIT
for _ in $(seq 1 25); do
  sleep 2
  if [ "$(curl -s -m 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/health")" = "200" ]; then break; fi
done
echo "   local health: $(curl -s -m 5 "http://127.0.0.1:$PORT/api/health")"

echo "== opening the public tunnel =="
"$BIN" tunnel --url "http://127.0.0.1:$PORT" --no-autoupdate > /tmp/kh-tunnel.log 2>&1 &
TUNNEL_PID=$!
trap 'kill $SERVER_PID $TUNNEL_PID 2>/dev/null' EXIT

URL=""
for _ in $(seq 1 30); do
  sleep 2
  URL="$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' /tmp/kh-tunnel.log | head -1 || true)"
  [ -n "$URL" ] && break
done
if [ -z "$URL" ]; then
  echo "Tunnel did not come up:" >&2
  tail -20 /tmp/kh-tunnel.log >&2
  exit 1
fi

echo
echo "  PHONE LINK:  $URL"
echo "  HEALTH:      $URL/api/health"
echo "  PASSWORD:    (the ADMIN_PASSWORD you exported)"
echo
curl -s -m 40 "$URL/api/health"; echo
echo
echo "Keep this terminal open. Ctrl+C stops the server and the tunnel."
wait
