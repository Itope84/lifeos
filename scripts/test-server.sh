#!/usr/bin/env bash
# A throwaway LifeOS for trying things: data in /tmp/lifeos-test, http://localhost:8866 (OpenCode 8867, life 8869).
# Stops whatever holds those ports first, so a stale test server can't answer instead.
# Usage: scripts/test-server.sh [stop]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
for port in 8866 8867 8869; do
  pids="$(lsof -t -nP -iTCP:$port -sTCP:LISTEN 2>/dev/null || true)"
  [ -n "$pids" ] && kill $pids 2>/dev/null || true
done
[[ "${1:-}" == "stop" ]] && exit 0
sleep 1
mkdir -p /tmp/lifeos-test
cd "$root/apps/server"
LIFEOS_TEST=1 LIFEOS_HOME=/tmp/lifeos-test LIFEOS_PORT=8866 LIFEOS_OPENCODE_PORT=8867 LIFEOS_INTERNAL_PORT=8869 LIFEOS_TLS_CERT= \
  nohup npx tsx src/index.ts >/tmp/lifeos-test/server.log 2>&1 &
for _ in $(seq 1 30); do curl -fsS localhost:8866/api/health >/dev/null 2>&1 && break; sleep 0.5; done
curl -fsS localhost:8866/api/health >/dev/null || { tail -20 /tmp/lifeos-test/server.log; exit 1; }
echo "Test server on http://localhost:8866 (log /tmp/lifeos-test/server.log)"
