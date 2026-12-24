#!/bin/zsh
# The iPhone app. Usage:
#   scripts/ios.sh open        generate the Xcode project and open it
#   scripts/ios.sh sim [code]  build, install and launch in the simulator (a code from `pnpm cli invite` signs in)
#   scripts/ios.sh check [code] walk every screen (UI test) and save screenshots to /tmp/lifeos-ios-check
#   scripts/ios.sh install [device]  release build onto a paired iPhone (Xcode-managed ad hoc profile, no TestFlight)
#   scripts/ios.sh release     archive, sign and upload to TestFlight (not used: TestFlight builds expire in 90 days)
# Release signing lives in secrets/ (gitignored): the distribution key in its own keychain
# (signing.keychain-db, password in signing.keychain.pass) and the App Store Connect key AuthKey_*.p8.
set -euo pipefail
# Your Apple team id: xcodegen puts it in the project, and exports are signed with it.
export LIFEOS_APPLE_TEAM="${LIFEOS_APPLE_TEAM:-}"
cd "$(dirname "$0")/../apps/ios"
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
SIM="${LIFEOS_SIM:-iPhone 18 Pro}"

xcodegen generate --quiet

case "${1:-open}" in
  open)
    open LifeOS.xcodeproj
    ;;
  sim)
    xcodebuild -project LifeOS.xcodeproj -scheme LifeOS -destination "platform=iOS Simulator,name=$SIM" \
      -derivedDataPath build -quiet build
    xcrun simctl boot "$SIM" 2>/dev/null || true
    xcrun simctl bootstatus "$SIM" -b >/dev/null
    xcrun simctl install "$SIM" build/Build/Products/Debug-iphonesimulator/LifeOS.app
    SIMCTL_CHILD_LIFEOS_CODE="${2:-}" xcrun simctl launch "$SIM" com.example.lifeos
    ;;
  check)
    # Walk every screen against the real server (UI test); screenshots land in /tmp/lifeos-ios-check.
    rm -rf build/check.xcresult /tmp/lifeos-ios-check
    TEST_RUNNER_LIFEOS_CODE="${2:-}" xcodebuild -project LifeOS.xcodeproj -scheme LifeOS \
      -destination "platform=iOS Simulator,name=$SIM" -derivedDataPath build -resultBundlePath build/check.xcresult \
      -quiet test || true
    mkdir -p /tmp/lifeos-ios-check
    xcrun xcresulttool export attachments --path build/check.xcresult --output-path /tmp/lifeos-ios-check
    ls /tmp/lifeos-ios-check
    ;;
  install)
    # Release build signed automatically by Xcode's account (Apple Development, then exported with a team ad hoc
    # profile that Xcode keeps renewed; it carries the App Group the widgets share), installed over cable or network.
    rm -rf build/AdHoc.xcarchive build/adhoc
    xcodebuild -project LifeOS.xcodeproj -scheme LifeOS -configuration Release -destination 'generic/platform=iOS' \
      -archivePath build/AdHoc.xcarchive CURRENT_PROJECT_VERSION="$(date +%Y%m%d%H%M)" \
      CODE_SIGN_STYLE=Automatic CODE_SIGN_IDENTITY="Apple Development" PROVISIONING_PROFILE_SPECIFIER= \
      -allowProvisioningUpdates -quiet archive
    cat > build/adhoc.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>release-testing</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>$LIFEOS_APPLE_TEAM</string>
  <key>compileBitcode</key><false/>
  <key>thinning</key><string>&lt;none&gt;</string>
</dict></plist>
PLIST
    xcodebuild -exportArchive -archivePath build/AdHoc.xcarchive -exportPath build/adhoc \
      -exportOptionsPlist build/adhoc.plist -allowProvisioningUpdates -quiet
    rm -rf build/adhoc/Payload && (cd build/adhoc && unzip -q LifeOS.ipa)
    xcrun devicectl list devices --json-output /tmp/lifeos-devices.json >/dev/null 2>&1 || true
    DEVICE="${2:-$(python3 -c 'import json; d=[x["identifier"] for x in json.load(open("/tmp/lifeos-devices.json"))["result"]["devices"] if x.get("hardwareProperties",{}).get("reality")=="physical"]; print(d[0] if d else "")' 2>/dev/null)}"
    [[ -n "$DEVICE" ]] || { echo "No iPhone paired: plug it in once, unlock, tap Trust." >&2; exit 1; }
    xcrun devicectl device install app --device "$DEVICE" build/adhoc/Payload/LifeOS.app
    ;;
  release)
    : "${ASC_KEY_ID:?Set ASC_KEY_ID to your App Store Connect key id}"
    SECRETS="$PWD/../../secrets"
    KC="$SECRETS/signing.keychain-db"
    security unlock-keychain -p "$(cat "$SECRETS/signing.keychain.pass")" "$KC"
    rm -rf build/LifeOS.xcarchive build/export
    mkdir -p build && sed "s/YOURTEAMID/$LIFEOS_APPLE_TEAM/" ExportOptions.plist > build/ExportOptions.plist
    xcodebuild -project LifeOS.xcodeproj -scheme LifeOS -configuration Release -destination 'generic/platform=iOS' \
      -archivePath build/LifeOS.xcarchive CURRENT_PROJECT_VERSION="$(date +%Y%m%d%H%M)" \
      OTHER_CODE_SIGN_FLAGS="--keychain $KC" -quiet archive
    xcodebuild -exportArchive -archivePath build/LifeOS.xcarchive -exportPath build/export \
      -exportOptionsPlist build/ExportOptions.plist -quiet
    mkdir -p ~/.appstoreconnect/private_keys
    cp "$SECRETS/AuthKey_$ASC_KEY_ID.p8" ~/.appstoreconnect/private_keys/
    xcrun altool --upload-app -f build/export/LifeOS.ipa -t ios --apiKey "$ASC_KEY_ID" \
      --apiIssuer "$(grep -oE '[0-9a-f-]{36}' "$SECRETS/issuer.md")"
    ;;
  *)
    echo "usage: scripts/ios.sh open | sim [code] | check [code] | install [device] | release" >&2
    exit 1
    ;;
esac
