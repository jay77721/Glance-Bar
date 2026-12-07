#!/usr/bin/env bash
set -euo pipefail

archive=${1:?pass the .app zip path}
mkdir -p "$HOME/Applications"
installed=$(mktemp -d "$HOME/Applications/glance-validation.XXXXXX")
trap 'rm -rf "$installed"' EXIT
ditto -x -k "$archive" "$installed"
app="$installed/Glance Bar.app"
codesign --verify --strict "$app"
plist="$app/Contents/Info.plist"
[[ $(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$plist") == com.glance.bar ]]
exe=$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$plist")
lipo "$app/Contents/MacOS/$exe" -verify_arch arm64

if [[ ${MAC_DOWNLOADS_VALIDATION:-0} == 1 ]]; then
  /usr/libexec/PlistBuddy -c 'Print NSDownloadsFolderUsageDescription' "$plist" >/dev/null
  export GLANCE_MAC_CARD_OBSERVER="$installed/check-download-card"
  xcrun swiftc -parse-as-library "$(dirname "$0")/observe-macos-download-card.swift" -o "$GLANCE_MAC_CARD_OBSERVER"
  swift "$(dirname "$0")/observe-installed-macos-app.swift" "$app" --downloads
else
  swift "$(dirname "$0")/observe-installed-macos-app.swift" "$app"
  bash "$(dirname "$0")/verify-installed-macos-position.sh" "$app"
fi
rm -rf "$installed"
trap - EXIT
[[ ! -e "$app" ]]
echo "Removed the installed validation bundle."
