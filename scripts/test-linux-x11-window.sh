#!/usr/bin/env bash
# Run only against an isolated X11 display, window manager and session bus.
set -euo pipefail
binary=$(realpath "${1:?usage: test-linux-x11-window.sh /path/to/validation-binary}")
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/remove-linux-test-state.sh"
scratch=$(mktemp -d)
trap 'remove_linux_test_state "$scratch" "$scratch/run"' EXIT
export XDG_CONFIG_HOME="$scratch/config" XDG_CACHE_HOME="$scratch/cache"
export XDG_RUNTIME_DIR="$scratch/run" XDG_DATA_HOME="$scratch/data" XDG_STATE_HOME="$scratch/state"
mkdir -m 700 "$XDG_RUNTIME_DIR"
export GDK_BACKEND=x11 NO_AT_BRIDGE=0
timeout 100s dbus-run-session -- xvfb-run -a -s '-screen 0 1280x800x24' \
  /usr/bin/python3 "$script_dir/check-linux-x11-window.py" "$binary"
