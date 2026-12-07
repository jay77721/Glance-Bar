#!/usr/bin/env bash
# Exercise the native reader against Plasma's own notification server and inhibitor.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ${1:-} == --session ]]; then
  plasmashell --version
  openbox >"$GLANCE_PLASMA_TEST_DIR/openbox.log" 2>&1 &
  wm=$!
  trap 'kill "$wm" 2>/dev/null || true; wait "$wm" 2>/dev/null || true' EXIT
  gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
    --method org.freedesktop.DBus.StartServiceByName org.kde.ActivityManager 0 >/dev/null
  log="$GLANCE_PLASMA_TEST_DIR/plasma-test.log"
  if ! cargo test --locked --manifest-path src-tauri/Cargo.toml --lib --features linux-focus-validation \
    commands::focus::linux::plasma_test::reads_plasma_and_recovers_after_its_owner_exits -- --ignored --exact --nocapture >"$log" 2>&1; then
    tail -n 80 "$log" >&2
    exit 1
  fi
  grep -E '^Plasma focus:|^test result: ok\. 1 passed;' "$log"
  grep -q '^test result: ok\. 1 passed;' "$log"
  exit
fi

for tool in plasmashell plasma_waitforname kde-inhibit openbox xvfb-run dbus-run-session gdbus; do
  command -v "$tool" >/dev/null || { echo "Required desktop tool missing: $tool" >&2; exit 1; }
done
# Compile before starting the time-bounded, isolated desktop session.
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib --features linux-focus-validation --no-run
state=$(mktemp -d)
trap 'rm -rf --one-file-system -- "$state"' EXIT
export GLANCE_PLASMA_TEST_DIR="$state"
export XDG_CONFIG_HOME="$state/config" XDG_CACHE_HOME="$state/cache" XDG_DATA_HOME="$state/data"
export XDG_STATE_HOME="$state/state" XDG_RUNTIME_DIR="$state/runtime"
mkdir -p "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_STATE_HOME" "$XDG_DATA_HOME/dbus-1/services"
mkdir -m 700 "$XDG_RUNTIME_DIR"
# Preserve Plasma's real activation helper and record whether the observer started it.
cat > "$state/activate" <<'ACTIVATE'
#!/bin/sh
touch "$GLANCE_PLASMA_TEST_DIR/activated"
exec plasma_waitforname org.freedesktop.Notifications
ACTIVATE
chmod +x "$state/activate"
cat > "$XDG_DATA_HOME/dbus-1/services/org.freedesktop.Notifications.service" <<SERVICE
[D-BUS Service]
Name=org.freedesktop.Notifications
Exec="$state/activate"
SERVICE
export XDG_CURRENT_DESKTOP=KDE XDG_SESSION_TYPE=x11 QT_QPA_PLATFORM=xcb QT_QUICK_BACKEND=software
export LIBGL_ALWAYS_SOFTWARE=1
# The private D-Bus and X11 desktop also isolate the KDE settings and the notification inhibitor.
timeout --kill-after=5s 110s xvfb-run -a -s '-screen 0 1280x800x24' dbus-run-session -- bash "$0" --session
