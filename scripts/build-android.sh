#!/usr/bin/env bash
# Builds the native LifeOS Android app (apps/android, Kotlin/Compose), signed with the private key in secrets/,
# and puts it where the server offers it: ~/lifeos-data/android/lifeos.apk, downloaded from Settings on the web
# and checked for updates by the app itself (version.json).
# Usage: scripts/build-android.sh
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
for jh in /opt/homebrew/opt/openjdk@17 /usr/local/opt/openjdk@17; do
  [[ -x "$jh/bin/javac" ]] && export JAVA_HOME="$jh" && break
done
[[ -x "${JAVA_HOME:-}/bin/javac" ]] || { echo "JDK 17 is needed (brew install openjdk@17)."; exit 1; }
[[ -f "$root/secrets/android-release.jks" && -f "$root/secrets/android-keystore.pass" ]] \
  || { echo "The signing key is missing from secrets/."; exit 1; }
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$JAVA_HOME/bin:$PATH"
# A version code that only goes up, so the phone takes each build as an update.
code=$(( $(date +%s) / 60 ))
cd "$root/apps/android"
apk=app/build/outputs/apk/release/app-release.apk
rm -f "$apk"
nice -n 15 ./gradlew assembleRelease -q --max-workers=4 -PversionCode="$code" 2>&1 | { grep -v '^w:' || true; }
[[ -f "$apk" ]] || { echo "Build failed."; exit 1; }
out="$HOME/lifeos-data/android"
mkdir -p "$out"
cp "$apk" "$out/lifeos.apk"
printf '{"versionCode":%s,"builtAt":"%s"}\n' "$code" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$out/version.json"
echo "APK: $out/lifeos.apk (version $code)"
