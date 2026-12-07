#!/usr/bin/env bash
# Run the Linux reader against an isolated dconf profile and session bus.
set -euo pipefail
cd "$(dirname "$0")/.."

state_dir=$(mktemp -d)
trap 'rm -rf -- "$state_dir"' EXIT
export XDG_CONFIG_HOME="$state_dir/config" XDG_RUNTIME_DIR="$state_dir/runtime"
export XDG_CACHE_HOME="$state_dir/cache" XDG_DATA_HOME="$state_dir/data" GSETTINGS_BACKEND=dconf
mkdir -p "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_DATA_HOME"
mkdir -m 700 "$XDG_RUNTIME_DIR"
# dconf profiles can name a system database or lock keys. Use only our user DB.
export DCONF_PROFILE="$state_dir/profile"
echo 'user-db:user' > "$DCONF_PROFILE"

dbus-run-session -- bash -euo pipefail <<'SESSION'
observe() {
  echo "Checking $1 focus: $2"
  XDG_CURRENT_DESKTOP="$1" GLANCE_EXPECT_FOCUS="$2" cargo test --locked \
    --manifest-path src-tauri/Cargo.toml --lib --features linux-focus-validation \
    commands::focus::linux::tests::reads_the_isolated_session -- --ignored --exact
}
gsettings set org.gnome.desktop.notifications show-banners true
observe GNOME inactive
gsettings set org.gnome.desktop.notifications show-banners false
observe GNOME active
observe XFCE unsupported
gsettings set org.gnome.desktop.notifications show-banners true
observe GNOME inactive
# A desktop runner may have a real notification daemon available for
# activation. Only assert the missing-service case on a bus without one.
bus_daemon=(gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus)
notifications=org.freedesktop.Notifications
owners=$("${bus_daemon[@]}" --method org.freedesktop.DBus.ListNames)
activatable=$("${bus_daemon[@]}" --method org.freedesktop.DBus.ListActivatableNames)
if [[ "$owners $activatable" != *"'$notifications'"* ]]; then
  observe KDE unsupported
  XDG_DATA_DIRS="$XDG_DATA_HOME" GSETTINGS_SCHEMA_DIR="$XDG_DATA_HOME" observe GNOME unsupported
fi
SESSION
