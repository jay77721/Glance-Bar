#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
GLANCE_MPRIS_FIXTURES=$(mktemp -d)
export GLANCE_MPRIS_FIXTURES
trap 'rm -rf -- "$GLANCE_MPRIS_FIXTURES"' EXIT
export DBUS_SESSION_BUS_ADDRESS="unix:path=$GLANCE_MPRIS_FIXTURES/session-bus"
export XDG_CONFIG_HOME="$GLANCE_MPRIS_FIXTURES/config"
export XDG_CACHE_HOME="$GLANCE_MPRIS_FIXTURES/cache"
for title in first second changed; do
  ffmpeg -nostdin -loglevel error -f lavfi -i anullsrc=r=22050:cl=mono -t 60 \
    -metadata title="$title" -metadata artist='MPRIS fixture' "$GLANCE_MPRIS_FIXTURES/$title.flac"
done
cargo test --locked --manifest-path src-tauri/Cargo.toml \
  --features linux-mpris-validation --lib \
  media::linux::players_test::observes_two_players_and_recovers -- --ignored --exact --nocapture
