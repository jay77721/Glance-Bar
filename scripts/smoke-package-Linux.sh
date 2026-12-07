#!/usr/bin/env bash
set -euo pipefail

executable=/usr/bin/glance-bar
desktop='/usr/share/applications/Glance Bar.desktop'

installed_pid() {
  local pid
  for pid in $(pgrep -u "$UID" -x glance-bar); do
    if [[ $(readlink "/proc/$pid/exe") == "$executable" ]]; then
      echo "$pid"
      return 0
    fi
  done
  return 1
}

# The nested invocation runs as the invoking user on an isolated X11 desktop.
if [[ ${1:-} == --desktop ]]; then
  openbox >"$XDG_RUNTIME_DIR/openbox.log" 2>&1 &
  wm_pid=$!
  app_pid=''
  panel_pid=''
  cleanup_desktop() {
    if [[ -n "$app_pid" && $(readlink "/proc/$app_pid/exe") == "$executable" ]]; then
      kill "$app_pid" 2>/dev/null || true
    fi
    if [[ -n "$panel_pid" ]]; then kill "$panel_pid" 2>/dev/null || true; fi
    kill "$wm_pid" 2>/dev/null || true
    wait "$wm_pid" 2>/dev/null || true
  }
  trap cleanup_desktop EXIT
  unset NO_AT_BRIDGE
  gsettings set org.gnome.desktop.interface toolkit-accessibility true
  gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus \
    --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled '<true>'
  if [[ ${MPRIS_VALIDATION:-0} == 0 && ${DESKTOP_PREVIEW:-0} == 0 ]]; then
    # A single tray plug-in makes the product icon unambiguous on this private panel.
    panel_config="$XDG_CONFIG_HOME/xfce4/xfconf/xfce-perchannel-xml"
    mkdir -p "$panel_config"
    cp "$(dirname "$0")/fixtures/xfce4-panel.xml" "$panel_config/"
    export XDG_CURRENT_DESKTOP=XFCE
    xfce4-panel --disable-wm-check >"$XDG_RUNTIME_DIR/panel.log" 2>&1 &
    panel_pid=$!
    gdbus wait --session --timeout=20 org.kde.StatusNotifierWatcher || { cat "$XDG_RUNTIME_DIR/panel.log" >&2; exit 1; }
  fi
  if [[ ${GLANCE_TEST_MISSING_SPACE:-0} == 1 ]]; then
    # This private Xvfb server starts with the standard X11 keyboard layout.
    mapfile -t space_codes < <(xmodmap -pke | awk '$1 == "keycode" { for (i=4; i<=NF; ++i) if ($i=="space") { print $2; break } }')
    ((${#space_codes[@]} > 0))
    for code in "${space_codes[@]}"; do xmodmap -e "keycode $code ="; done
  fi
  gio launch "$desktop"
  for ((i=0; i<45; i++)); do
    kill -0 "$wm_pid"
    if [[ -z "$app_pid" ]]; then app_pid=$(installed_pid || true); fi
    if [[ -n "$app_pid" ]]; then
      [[ $(readlink "/proc/$app_pid/exe") == "$executable" ]]
      if xdotool search --all --onlyvisible --pid "$app_pid" --name '^Glance Bar$' >/dev/null; then
        sleep 3
        [[ $(readlink "/proc/$app_pid/exe") == "$executable" ]]
        xdotool search --all --onlyvisible --pid "$app_pid" --name '^Glance Bar$' >/dev/null
        echo "$desktop launched $executable (PID $app_pid), which owns a visible Glance Bar window under X11."
        if [[ ${MPRIS_VALIDATION:-0} == 1 || ${DESKTOP_PREVIEW:-0} == 1 ]]; then
          timeout --kill-after=5s 300s /usr/bin/python3 "$(dirname "$0")/smoke-installed-mpris.py" "$app_pid"
        else
          if [[ ${GLANCE_TEST_MISSING_SPACE:-0} == 0 ]]; then
            timeout --kill-after=5s 120s /usr/bin/python3 "$(dirname "$0")/smoke-installed-preferences.py" "$app_pid" "$panel_pid" "$desktop"
            app_pid=$(installed_pid)
          fi
          timeout --kill-after=5s 150s /usr/bin/python3 "$(dirname "$0")/smoke-installed-tray.py" "$app_pid" "$panel_pid"
        fi
        exit 0
      fi
    fi
    sleep 1
  done
  echo "Timed out waiting for the installed product window." >&2
  exit 1
fi

package=$(realpath "${1:?pass the deb path}")
name=$(dpkg-deb -f "$package" Package)
[[ "$name" == glance-bar && $(dpkg-deb -f "$package" Architecture) == amd64 ]]
if [[ -e "$executable" || -e "$desktop" ]] || dpkg-query -W -f='${db:Status-Status}' "$name" 2>/dev/null | grep -qx installed; then
  echo "An installation already exists. Use a clean Ubuntu test machine." >&2
  exit 1
fi

if [[ ${DESKTOP_PREVIEW:-0} == 1 ]]; then
  source "$(dirname "$0")/remove-linux-test-state.sh"
fi
state=$(mktemp -d)
cleanup() {
  sudo apt-get purge -y "$name" >/dev/null
  if [[ ${DESKTOP_PREVIEW:-0} == 1 ]]; then
    remove_linux_test_state "$state" "$state/runtime"
  else
    rm -rf "$state"
  fi
}
trap cleanup EXIT
sudo apt-get install -y "$package"
files=$(dpkg-query -L "$name")
grep -Fx "$executable" <<< "$files"
grep -Fx "$desktop" <<< "$files"
if grep -Fxq '/usr/bin/app' <<< "$files"; then
  echo "The package still claims the generic /usr/bin/app." >&2
  exit 1
fi
[[ -x "$executable" ]]
grep -Ex 'Exec=(/usr/bin/)?glance-bar( %[fFuU])?' "$desktop"
icon=$(sed -n 's/^Icon=//p' "$desktop")
[[ "$icon" =~ ^[A-Za-z0-9_.-]+$ ]]
icon_file="/usr/share/icons/hicolor/32x32/apps/$icon.png"
grep -Fx "$icon_file" <<< "$files"
[[ -s "$icon_file" ]]
if [[ ${DESKTOP_PREVIEW:-0} == 1 ]]; then
  # Keep the installed browser tools reachable when isolating the product's cache.
  export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-${XDG_CACHE_HOME:-$HOME/.cache}/ms-playwright}"
fi
export XDG_CONFIG_HOME="$state/config" XDG_DATA_HOME="$state/data" XDG_CACHE_HOME="$state/cache" XDG_RUNTIME_DIR="$state/runtime"
mkdir -p "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME"
mkdir -m 700 "$XDG_RUNTIME_DIR"
if [[ ${DESKTOP_PREVIEW:-0} == 1 ]]; then
  export XDG_CURRENT_DESKTOP=GNOME GSETTINGS_BACKEND=dconf DCONF_PROFILE="$state/dconf-profile"
  printf 'user-db:user\n' > "$DCONF_PROFILE"
  export GLANCE_PREVIEW_DOWNLOAD_DIR="$state/preview-downloads"
  mkdir "$GLANCE_PREVIEW_DOWNLOAD_DIR"
  printf 'XDG_DOWNLOAD_DIR="%s"\n' "$GLANCE_PREVIEW_DOWNLOAD_DIR" > "$XDG_CONFIG_HOME/user-dirs.dirs"
fi
export GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
if ! bwrap --ro-bind / / --unshare-user /usr/bin/true >/dev/null 2>&1; then
  # Some hosted images restrict unprivileged user namespaces via AppArmor.
  export WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1
  echo "WebKit sandbox disabled for this isolated smoke process: user namespace probe failed."
fi
mkdir -p "$state/home"
run_private_desktop() {
  env HOME="$state/home" GLANCE_TEST_MISSING_SPACE="$1" xvfb-run -a --server-args="-screen 0 1280x800x24" \
    dbus-run-session -- bash "$0" --desktop
}
run_private_desktop 0
if [[ ${MPRIS_VALIDATION:-0} == 0 ]]; then
  run_private_desktop 1
fi
if [[ ${DESKTOP_PREVIEW:-0} == 1 ]]; then
  "$(dirname "$0")/test-linux-x11-window.sh" "$executable"
fi
cleanup
trap - EXIT
[[ ! -e "$executable" && ! -e "$desktop" ]]
remaining=$(dpkg-query -W -f='${db:Status-Status}' "$name" 2>/dev/null || true)
[[ -z "$remaining" || "$remaining" == not-installed ]]
echo "APT purged the package. The dpkg record, installed executable and desktop launcher are gone."
