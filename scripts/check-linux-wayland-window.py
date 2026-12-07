"""Verify the production WebKit controls and exported tray actions for two Sway client backends."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import time

import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, Gio, GLib

helpers = runpy.run_path(str(Path(__file__).with_name("smoke-installed-tray.py")))
wait = helpers["wait"]
command = helpers["command"]
nodes = helpers["nodes"]


def surface(pid, title="Glance Bar"):
    pending = [json.loads(command("swaymsg", "-r", "-t", "get_tree"))]
    while pending:
        node = pending.pop()
        if node.get("pid") == pid and node.get("name") == title:
            return node
        pending.extend(node["nodes"] + node["floating_nodes"])
    return None


def click_tray(bus, pid, wanted):
    props = "org.freedesktop.DBus.Properties"
    watcher = "org.kde.StatusNotifierWatcher"
    items = helpers["call"](bus, watcher, "/StatusNotifierWatcher", props, "Get",
                            GLib.Variant("(ss)", (watcher, "RegisteredStatusNotifierItems")))
    if len(items) != 1:
        return False
    address, _, path = items[0].partition("/")
    if helpers["bus_pid"](bus, address) != pid:
        return False
    menu = helpers["call"](bus, address, "/" + path, props, "Get",
                           GLib.Variant("(ss)", ("org.kde.StatusNotifierItem", "Menu")))
    interface = "com.canonical.dbusmenu"
    layout = bus.call_sync(address, menu, interface, "GetLayout", GLib.Variant(
        "(iias)", (0, 1, ["label", "enabled", "visible"])), None, Gio.DBusCallFlags.NONE, 2000, None)
    for item, row, _ in layout.unpack()[1][2]:
        if row.get("label") == wanted and row.get("enabled", True) and row.get("visible", True):
            bus.call_sync(address, menu, interface, "Event", GLib.Variant(
                "(isvu)", (item, "clicked", GLib.Variant("i", 0), 0)), None, Gio.DBusCallFlags.NONE, 2000, None)
            return True
    return False


def policy_controls(pid):
    states = {}
    for node in nodes({pid}):
        if node.get_name() in ("Always Float", "Avoid Fullscreen") and node.get_action_iface():
            state = node.get_state_set()
            if node.get_role() != Atspi.Role.CHECK_MENU_ITEM:
                states[node.get_name()] = (state.contains(Atspi.StateType.ENABLED), state.contains(Atspi.StateType.CHECKED))
    return states


def fullscreen_peer():
    peer_script = Path(__file__).with_name("check-linux-x11-window.py")
    peer = subprocess.Popen([sys.executable, peer_script, "--peer"], env=dict(os.environ, GDK_BACKEND="wayland"))
    try:
        window = wait("second Wayland surface", lambda: surface(peer.pid, "Glance X11 validation peer"))
        command("swaymsg", f"[con_id={window['id']}]", "fullscreen", "enable")
        wait("active fullscreen peer", lambda: surface(peer.pid, "Glance X11 validation peer")["fullscreen_mode"] == 1 and surface(peer.pid, "Glance X11 validation peer")["focused"])
        # Two 700ms overlay-policy polling intervals.
        until = time.monotonic() + 1.6
        while time.monotonic() < until:
            state = surface(peer.pid, "Glance X11 validation peer")
            assert state["focused"] and state["fullscreen_mode"] == 1
            time.sleep(0.12)
    finally:
        peer.terminate()
        peer.wait(timeout=5)


def exercise(binary, bus, backend):
    app = subprocess.Popen([binary], env=dict(os.environ, GDK_BACKEND=backend))
    try:
        pid = app.pid
        first = wait("initial mapped surface", lambda: surface(pid))
        expected = "xdg_shell" if backend == "wayland" else "xwayland"
        assert first["visible"] and first["shell"] == expected, first
        assert (first["window"] is None) == (backend == "wayland"), first
        locale = Path(__file__).resolve().parents[1] / "src/i18n/en.json"
        titles = {json.loads(locale.read_text())["settings"]["panel"]["title"]}
        wait("WebKit Resident card", lambda: helpers["web_view"](pid, False, titles))
        for label, settings in [("Show / Recall Status Center", False), ("Open Settings", True)]:
            command("swaymsg", f"[con_id={surface(pid)['id']}]", "kill")
            wait("closed surface", lambda: surface(pid) is None)
            wait(label, lambda: click_tray(bus, pid, label))
            restored = wait("mapped recalled surface", lambda: surface(pid))
            assert restored["visible"] and restored["shell"] == expected and restored["window"] == first["window"]
            wait("recalled WebKit view", lambda: helpers["web_view"](pid, settings, titles))
        wait("disabled WebKit switches", lambda: policy_controls(pid) == {
            "Always Float": (False, False), "Avoid Fullscreen": (False, False)})
        preferences = json.loads((Path(os.environ["XDG_CONFIG_HOME"]) / "com.glance.bar/status-center-preferences.json").read_text())
        assert preferences["alwaysFloat"] is True and preferences["avoidFullscreen"] is True
        fullscreen_peer()
        print(f"{expected} PID {pid}, XID {first['window']}: Resident, same-process tray recall and Settings, "
              "disabled Settings switches, saved preferences preserved, fullscreen peer retained focus.", flush=True)
        assert app.poll() is None
        # The process can exit before the menu service replies to its Quit event.
        wait("native Quit", lambda: app.poll() is not None or click_tray(bus, pid, "Quit"))
        assert app.wait(timeout=8) == 0
    finally:
        if app.poll() is None:
            app.terminate()
            app.wait(timeout=5)


if __name__ == "__main__":
    Atspi.set_timeout(1000, 2000)
    capabilities = command("xprop", "-root", "_NET_SUPPORTED")
    assert "_NET_WM_STATE_ABOVE" not in capabilities and "_NET_WM_STATE_BELOW" not in capabilities, capabilities
    print(command("sway", "--version"), "XWayland omits ABOVE/BELOW", flush=True)
    session_bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    for gtk_backend in ("x11", "wayland"):
        exercise(sys.argv[1], session_bus, gtk_backend)
