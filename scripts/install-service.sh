#!/usr/bin/env bash
# Runs LifeOS on this Mac at login (port 8860, data in ~/lifeos-data). HTTPS with the Tailscale certificate when .env
# has LIFEOS_TLS_CERT / LIFEOS_TLS_KEY, at home and on the tailnet.
# Usage: scripts/install-service.sh              build the web app, install and (re)start the login item
#        scripts/install-service.sh --uninstall  stop and remove the login item (keeps ~/lifeos-data)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
label=com.example.lifeos.server
plist="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
port=8860
logs="$HOME/lifeos-data/logs"

if [[ "${1:-}" == "--uninstall" ]]; then
  launchctl bootout "$domain/$label" 2>/dev/null || true
  rm -f "$plist"
  echo "Removed LifeOS's login item."
  exit 0
fi

node_bin="$(dirname "$(command -v node)")"
[[ "$(node -v)" == v22* ]] || { echo "Node 22 is needed (found $(node -v))."; exit 1; }

echo "Building the web app…"
(cd "$root" && pnpm install --frozen-lockfile && pnpm build:app)

mkdir -p "$logs" "$(dirname "$plist")"
cat >"$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>WorkingDirectory</key><string>$root/apps/server</string>
  <!-- node itself, not pnpm → pnpm → tsx: those five wrapper processes held ~68 MB and did nothing. -->
  <key>ProgramArguments</key><array>
    <string>$node_bin/node</string>
    <string>--import</string>
    <string>tsx</string>
    <string>src/index.ts</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$node_bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>LIFEOS_PORT</key><string>$port</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$logs/$label.log</string>
  <key>StandardErrorPath</key><string>$logs/$label.log</string>
</dict></plist>
PLIST

launchctl bootout "$domain/$label" 2>/dev/null || true
# bootout returns before the old job is gone; bootstrap fails with "5: Input/output error" until it is. Retry.
for try in 1 2 3 4 5 6 7 8 9 10; do
  launchctl bootstrap "$domain" "$plist" 2>/dev/null && break
  [[ $try == 10 ]] && { echo "Could not start the service (launchctl bootstrap kept failing)."; exit 1; }
  sleep 1
done
scheme=http
grep -q '^LIFEOS_TLS_CERT=' "$root/.env" 2>/dev/null && scheme=https
# Up to 3 minutes: a busy Mac (an Android build) can make start-up slow.
for _ in $(seq 1 180); do curl -kfsS "$scheme://127.0.0.1:$port/api/health" >/dev/null 2>&1 && break; sleep 1; done
curl -kfsS "$scheme://127.0.0.1:$port/api/health" >/dev/null || { echo "The server didn't start; see $logs/$label.log"; exit 1; }
host="$(tailscale status --json | /usr/bin/python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')"
echo
echo "LifeOS is running: $scheme://$host:$port"
echo "Sign a device in with: pnpm cli invite"
