#!/bin/zsh
# Bundles the web's lesson code (apps/app/src/lib/lesson-bridge.ts) for the iPhone's JavaScriptCore.
# Run after changing lesson.ts or expr.js; the bundle is committed (apps/ios/LifeOS/Resources/lesson.js).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
esbuild=$(ls -d "$root"/node_modules/.pnpm/esbuild@*/node_modules/esbuild/bin/esbuild | tail -1)
"$esbuild" "$root/apps/app/src/lib/lesson-bridge.ts" --bundle --format=iife --platform=neutral \
  --main-fields=module,main --target=es2020 --minify --legal-comments=none \
  --outfile="$root/apps/ios/LifeOS/Resources/lesson.js"
