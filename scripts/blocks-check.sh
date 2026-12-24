#!/bin/zsh
# Draws the block fixtures (packages/shared/fixtures/blocks) on the web and in the iPhone simulator, from a
# throwaway server, so the native blocks can be compared with the web's. Screenshots land in
# /tmp/lifeos-blocks-check/{web,ios}. Usage: scripts/blocks-check.sh [web|ios|all]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
what="${1:-all}"
out=/tmp/lifeos-blocks-check
home=$(mktemp -d /tmp/lifeos-blocks-home.XXXX)
port=8869
host=$(/Applications/Tailscale.app/Contents/MacOS/Tailscale status --self --json 2>/dev/null \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
export LIFEOS_HOME=$home LIFEOS_PORT=$port LIFEOS_INTERNAL_PORT=8878 LIFEOS_OPENCODE_PORT=8879
[[ "$what" != ios ]] && rm -rf "$out/web"
[[ "$what" != web ]] && rm -rf "$out/ios"
mkdir -p "$out/web" "$out/ios"

cleanup() {
  [[ -n "${server:-}" ]] && kill "$server" 2>/dev/null || true
  lsof -tiTCP:$port -sTCP:LISTEN | xargs kill 2>/dev/null || true
  lsof -tiTCP:8879 -sTCP:LISTEN | xargs kill 2>/dev/null || true
  xcrun simctl shutdown all 2>/dev/null || true
  osascript -e 'quit app "Simulator"' 2>/dev/null || true
  rm -rf "$home"
}
trap cleanup EXIT

cd "$root/apps/server"
npx tsx src/cli.ts add-person tester >/dev/null
token=$(npx tsx src/cli.ts token tester | tail -1)
code=$(npx tsx src/cli.ts invite tester | grep -oE '[0-9]{6}' | tail -1)
npx tsx src/index.ts >"$out/server.log" 2>&1 &
server=$!
curl -sk --retry 30 --retry-delay 1 --retry-connrefused --retry-all-errors -o /dev/null "https://127.0.0.1:$port/api/health"

ids=()
for f in "$root"/packages/shared/fixtures/blocks/[0-9]*.md; do
  title=$(head -1 "$f" | sed 's/^# //')
  id=$(curl -sk -H "Authorization: Bearer $token" -H 'content-type: application/json' \
    -d "{\"title\":\"$title\"}" "https://127.0.0.1:$port/api/chats" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
  dir=$(find "$home" -type d -name "$id" | head -1)
  cp "$f" "$dir/page.md"
  cp -R "$root/packages/shared/fixtures/blocks/img" "$dir/img"
  ids+=("$id")
done
echo "Fixture chats: ${ids[*]}"

if [[ "$what" != ios ]]; then
  NODE_PATH="$root/../career-ops-client/node_modules" node "$root/scripts/blocks-web.cjs" \
    "https://127.0.0.1:$port" "$token" "$out/web" "${ids[@]}"
fi
if [[ "$what" != web ]]; then
  # The iPhone draws each fixture page full length in a hosted test (LifeOSTests/BlocksRender.swift).
  cd "$root/apps/ios"
  export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
  xcodegen generate --quiet
  xcodebuild -project LifeOS.xcodeproj -scheme LifeOS -destination "platform=iOS Simulator,name=${LIFEOS_SIM:-iPhone 18 Pro}" \
    -derivedDataPath build -only-testing:LifeOSTests/BlocksRender -quiet test
fi
echo "Screenshots in $out"
