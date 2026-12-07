#!/usr/bin/env bash
# Exercise both GTK backends with one private Sway compositor and session bus.
set -euo pipefail
if [[ ${1-} == --compositor ]]; then
  export WLR_BACKENDS=x11 WLR_RENDERER=pixman WLR_X11_OUTPUTS=1
  exec sway --unsupported-gpu -c "$GLANCE_TEST_STATE/sway.conf"
fi
if [[ ${1-} == --session ]]; then
  finish() {
    echo "$?" >"$GLANCE_TEST_STATE/result"
    swaymsg exit >/dev/null 2>&1 || true
  }
  trap finish EXIT
  exec >"$GLANCE_TEST_STATE/check.log" 2>&1
  gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus \
    --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled '<true>' >/dev/null
  # The panel runs on XWayland so Xfce releases with an X11-only panel work too.
  GDK_BACKEND=x11 xfce4-panel --disable-wm-check >"$GLANCE_TEST_STATE/panel.log" 2>&1 &
  gdbus wait --session --timeout=20 org.kde.StatusNotifierWatcher
  /usr/bin/python3 "$(dirname "$GLANCE_TEST_SCRIPT")/check-linux-wayland-window.py" "$GLANCE_TEST_BINARY"
  exit
fi
export GLANCE_TEST_BINARY
GLANCE_TEST_BINARY=$(realpath "${1:?usage: test-linux-wayland-window.sh /path/to/validation-binary}")
export GLANCE_TEST_SCRIPT
GLANCE_TEST_SCRIPT=$(realpath "${BASH_SOURCE[0]}")
script_dir=$(dirname "$GLANCE_TEST_SCRIPT")
source "$script_dir/remove-linux-test-state.sh"
export GLANCE_TEST_STATE
GLANCE_TEST_STATE=$(mktemp -d)
trap 'remove_linux_test_state "$GLANCE_TEST_STATE" "$XDG_RUNTIME_DIR"' EXIT
export HOME="$GLANCE_TEST_STATE/home" XDG_RUNTIME_DIR="$GLANCE_TEST_STATE/run"
export XDG_CONFIG_HOME="$GLANCE_TEST_STATE/config" XDG_CACHE_HOME="$GLANCE_TEST_STATE/cache"
export XDG_DATA_HOME="$GLANCE_TEST_STATE/data" XDG_STATE_HOME="$GLANCE_TEST_STATE/state"
export XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=sway PYTHONDONTWRITEBYTECODE=1
unset WAYLAND_DISPLAY SWAYSOCK NO_AT_BRIDGE
mkdir -p "$HOME" "$XDG_CONFIG_HOME/xfce4/xfconf/xfce-perchannel-xml" "$XDG_CONFIG_HOME/com.glance.bar"
mkdir -m 700 "$XDG_RUNTIME_DIR"
cp "$script_dir/fixtures/xfce4-panel.xml" "$XDG_CONFIG_HOME/xfce4/xfconf/xfce-perchannel-xml/"
echo '{"language":"en","alwaysFloat":true,"avoidFullscreen":true,"lockPosition":false}' \
  >"$XDG_CONFIG_HOME/com.glance.bar/status-center-preferences.json"
cat >"$GLANCE_TEST_STATE/sway.conf" <<'SWAY'
xwayland force
output * mode 1280x800
seat seat0 fallback true
default_border pixel 0
exec bash "$GLANCE_TEST_SCRIPT" --session
SWAY
compositor_status=0
timeout 140s dbus-run-session -- xvfb-run -a -s '-screen 0 1440x900x24' \
  bash "$GLANCE_TEST_SCRIPT" --compositor >"$GLANCE_TEST_STATE/sway.log" 2>&1 || compositor_status=$?
if [[ -f "$GLANCE_TEST_STATE/check.log" ]]; then cat "$GLANCE_TEST_STATE/check.log"; fi
if [[ ! -s "$GLANCE_TEST_STATE/result" || $(<"$GLANCE_TEST_STATE/result") != 0 ]]; then
  tail -15 "$GLANCE_TEST_STATE/sway.log" >&2
  exit 1
fi
exit "$compositor_status"
