#!/usr/bin/env bash
set -euo pipefail

app=${1:?pass the installed bundle}
scripts=$(cd "$(dirname "$0")" && pwd)
if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != macOS ]]; then
  exec swift "$scripts/observe-installed-macos-app.swift" "$app" --position
fi

# On the hosted 1024-point display, adding or removing an application tile
# can resize the Dock during launch. Keep the work area fixed for this test.
scratch=$(mktemp -d)
dock_domain=com.apple.dock
original=$(defaults read "$dock_domain" tilesize 2>/dev/null || true)
value_type=$(defaults read-type "$dock_domain" tilesize 2>/dev/null || true)
case "$value_type" in
  '') restore_type='' ;;
  *integer*) restore_type=-int ;;
  *float*) restore_type=-float ;;
  *) echo "Unexpected Dock tilesize preference type: $value_type" >&2; rmdir "$scratch"; exit 1 ;;
esac

watcher=''
cleanup() {
  touch "$scratch/stop"
  if [[ -n $watcher ]]; then wait "$watcher" || true; fi
  if [[ -n $restore_type ]]; then
    defaults write "$dock_domain" tilesize "$restore_type" "$original"
  else
    defaults delete "$dock_domain" tilesize
  fi
  killall -u "$(id -un)" Dock || true
  rm -rf "$scratch"
}
trap cleanup EXIT
defaults write "$dock_domain" tilesize -int 24
killall -u "$(id -un)" Dock
xcrun swiftc "$scripts/read-macos-work-area.swift" -o "$scratch/work-area"
sleep 3
expected=$("$scratch/work-area")
echo "Checking the installed bar in AppKit work area $expected"

# A fresh process sees workspace changes that a command-line AppKit client
# can cache. Any change invalidates the fixture and fails the existing check.
(
  while [[ ! -e "$scratch/stop" ]]; do
    observed=$("$scratch/work-area")
    if [[ "$observed" != "$expected" ]]; then
      echo "AppKit work area changed from $expected to $observed during position recovery." >&2
      exit 1
    fi
    sleep 0.15
  done
) &
watcher=$!
swift "$scripts/observe-installed-macos-app.swift" "$app" --position
touch "$scratch/stop"
wait "$watcher"
watcher=''
