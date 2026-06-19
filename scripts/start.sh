#!/usr/bin/env bash
# Event-day launch script. Strict startup ordering so the QR is never shown
# before the public URL is real:
#   1. (optional) lint + load fresh content
#   2. start the server, keep the laptop awake (caffeinate)
#   3. wait for the server health check
#   4. bring up cloudflared, parse its assigned URL
#   5. publish the URL (host page shows the QR only now) and print it + a QR
#
# Usage:
#   scripts/start.sh                       # resume the active session
#   scripts/start.sh --new content/sample-game.json   # start a fresh event
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
PORT="${PORT:-3000}"
RUNTIME="$ROOT/runtime"
URL_FILE="$RUNTIME/public-url.txt"
mkdir -p "$RUNTIME"
rm -f "$URL_FILE"

SERVER_PID=""
TUNNEL_PID=""
cleanup() {
  echo
  echo "[start] shutting down..."
  [ -n "$TUNNEL_PID" ] && kill "$TUNNEL_PID" 2>/dev/null
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  rm -f "$URL_FILE"
}
trap cleanup EXIT INT TERM

# 1. optional fresh content
if [ "${1:-}" = "--new" ]; then
  CONTENT="${2:?--new requires a content json path}"
  echo "[start] linting $CONTENT"
  node scripts/lint-content.mjs "$CONTENT" || { echo "[start] content invalid, aborting"; exit 1; }
  echo "[start] loading fresh session"
  node scripts/load-content.mjs "$CONTENT" || { echo "[start] load failed, aborting"; exit 1; }
fi

# 2. keep awake (macOS) and start the server
CAFFEINATE=""
if command -v caffeinate >/dev/null 2>&1; then
  CAFFEINATE="caffeinate -dimsu"
  echo "[start] caffeinate active: laptop will not sleep while running"
fi
PORT="$PORT" $CAFFEINATE node server/index.js >"$RUNTIME/server.log" 2>&1 &
SERVER_PID=$!
echo "[start] server pid $SERVER_PID, port $PORT"

# 3. wait for health
for i in $(seq 1 30); do
  if curl -fs "http://localhost:$PORT/healthz" >/dev/null 2>&1; then break; fi
  sleep 0.5
  if [ "$i" = "30" ]; then echo "[start] server did not become healthy"; exit 1; fi
done
echo "[start] server healthy"

# 4. bring up the tunnel (or fall back to LAN)
PUBLIC_URL=""
if command -v cloudflared >/dev/null 2>&1; then
  echo "[start] starting cloudflared tunnel..."
  cloudflared tunnel --url "http://localhost:$PORT" >"$RUNTIME/cloudflared.log" 2>&1 &
  TUNNEL_PID=$!
  for i in $(seq 1 60); do
    PUBLIC_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$RUNTIME/cloudflared.log" 2>/dev/null | head -1)"
    [ -n "$PUBLIC_URL" ] && break
    sleep 0.5
  done
  if [ -z "$PUBLIC_URL" ]; then echo "[start] could not get a tunnel URL (see runtime/cloudflared.log)"; exit 1; fi
else
  LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo localhost)"
  PUBLIC_URL="http://$LAN_IP:$PORT"
  echo "[start] cloudflared not installed. Falling back to LAN: $PUBLIC_URL"
  echo "[start] (install with: brew install cloudflared  for a public link)"
fi

# 5. publish the URL (host page QR appears now) and print everything
echo "$PUBLIC_URL" > "$URL_FILE"
INFO="$(node scripts/session-info.mjs)"
PIN="$(node -e "process.stdout.write((JSON.parse(process.argv[1]).pin)||'')" "$INFO")"
HOST_TOKEN="$(node -e "process.stdout.write((JSON.parse(process.argv[1]).hostToken)||'')" "$INFO")"

echo
echo "==================================================================="
echo "  JOIN URL : $PUBLIC_URL"
echo "  PIN      : $PIN"
echo "  HOST     : http://localhost:$PORT/host.html?token=$HOST_TOKEN"
echo "==================================================================="
echo "  Guests scan this QR:"
node scripts/print-qr.mjs "$PUBLIC_URL" || true
echo "  Ctrl-C to stop. Do NOT restart mid-event (the URL would rotate)."
echo "==================================================================="

wait "$SERVER_PID"
