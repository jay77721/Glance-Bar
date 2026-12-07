"""Drive the installed app's native Xfce tray menu on a private X11 desktop."""
from contextlib import contextmanager, nullcontext
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, Gio, GLib


def command(*args, check=True):
    return subprocess.run(args, capture_output=True, text=True, check=check, timeout=5).stdout.strip()


def wait(description, probe):
    deadline = time.monotonic() + 18
    last = None
    while time.monotonic() < deadline:
        try:
            last = probe()
            if last:
                return last
        except GLib.Error as error:
            last = str(error)
        time.sleep(0.2)
    raise RuntimeError(f"Timed out waiting for {description}: {last!r}")


def call(bus, name, path, interface, method, parameters):
    return bus.call_sync(name, path, interface, method, parameters, None,
                         Gio.DBusCallFlags.NONE, 2000, None).unpack()[0]


def bus_pid(bus, name):
    return call(bus, "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                "GetConnectionUnixProcessID", GLib.Variant("(s)", (name,)))


def registered_item(bus):
    registered = call(bus, "org.kde.StatusNotifierWatcher", "/StatusNotifierWatcher", "org.freedesktop.DBus.Properties",
                      "Get", GLib.Variant("(ss)", ("org.kde.StatusNotifierWatcher", "RegisteredStatusNotifierItems")))
    if len(registered) == 1:
        address, _, path = registered[0].partition("/")
        return address, "/" + path, bus_pid(bus, address)
    return None


def tray_menu(bus, app_pid):
    item = registered_item(bus)
    if not item:
        return None
    address, path, owner = item
    if owner != app_pid:
        raise RuntimeError("The only registered tray icon belongs to another process")
    props = "org.freedesktop.DBus.Properties"
    menu = call(bus, address, path, props, "Get", GLib.Variant("(ss)", ("org.kde.StatusNotifierItem", "Menu")))
    layout = bus.call_sync(address, menu, "com.canonical.dbusmenu", "GetLayout",
                           GLib.Variant("(iias)", (0, 1, ["label", "type", "enabled", "visible"])), None,
                           Gio.DBusCallFlags.NONE, 2000, None).unpack()[1]
    return [row["label"] for _, row, _ in layout[2] if "label" in row and row.get("visible", True) and row.get("enabled", True)]


def nodes(pids):
    # Dispatch AT-SPI's pending events before reading the native GTK/WebKit trees.
    context = GLib.MainContext.default()
    until = time.monotonic() + 0.1
    while context.pending() and time.monotonic() < until:
        context.iteration(False)
    desktop = Atspi.get_desktop(0)
    apps = (desktop.get_child_at_index(i) for i in range(desktop.get_child_count()))
    pending = [app for app in apps if app and app.get_process_id() in pids]
    while pending:
        node = pending.pop()
        yield node
        for i in range(node.get_child_count()):
            child = node.get_child_at_index(i)
            if child:
                pending.append(child)


def tray_icon(panel_pid, watcher_pid):
    buttons = set()
    for node in nodes({panel_pid, watcher_pid}):
        if node.get_role() == Atspi.Role.PUSH_BUTTON and node.get_state_set().contains(Atspi.StateType.SHOWING):
            box = node.get_extents(Atspi.CoordType.SCREEN)
            if box.x >= 0 and box.y >= 0 and box.width > 1 and box.height > 1:
                buttons.add((box.x + box.width // 2, box.y + box.height // 2))
    if len(buttons) == 1:
        return buttons.pop()
    # An external GTK plug-in may register with the watcher before its button
    # appears in the panel accessibility tree. Our fixture hosts only the tray.
    windows = command("xdotool", "search", "--onlyvisible", "--pid", str(watcher_pid), check=False).splitlines()
    plugs = [wid for wid in windows if "_XEMBED_INFO(_XEMBED_INFO)" in command("xprop", "-id", wid, "_XEMBED_INFO", check=False)]
    if len(plugs) == 1:
        box = dict(line.split("=", 1) for line in command("xdotool", "getwindowgeometry", "--shell", plugs[0]).splitlines())
        width, height = int(box["WIDTH"]), int(box["HEIGHT"])
        if width > 5 and height > 5:
            return int(box["X"]) + width // 2, int(box["Y"]) + height // 2
    return None


def visible_window(pid):
    return command("xdotool", "search", "--all", "--onlyvisible", "--pid", str(pid), "--name", "^Glance Bar$", check=False)


def popup_is_visible(watcher_pid):
    windows = command("xdotool", "search", "--onlyvisible", "--pid", str(watcher_pid), check=False).splitlines()
    return any("_NET_WM_WINDOW_TYPE_POPUP_MENU" in command("xprop", "-id", wid, "_NET_WM_WINDOW_TYPE", check=False)
               for wid in windows)


def web_view(pid, want_settings, titles):
    found = {(node.get_role(), node.get_name() or "") for node in nodes({pid})}
    document = any(role == Atspi.Role.DOCUMENT_WEB for role, _ in found)
    cpu = any(role == Atspi.Role.PROGRESS_BAR and "CPU" in name for role, name in found)
    settings = any(role == Atspi.Role.DIALOG and name in titles for role, name in found)
    return document and cpu and settings == want_settings


def activate_menu(panel_pid, watcher, labels, label):
    x, y = wait("the panel's single visible tray button", lambda: tray_icon(panel_pid, watcher))
    command("xdotool", "mousemove", str(x), str(y), "click", "3")
    wait("the panel's native popup menu", lambda: popup_is_visible(watcher))
    # Read the published menu order, then navigate the actual GTK popup.
    command("xdotool", "key", "Home", *(["Down"] * labels.index(label)), "Return")


def login_switch(pid, labels, checked):
    for node in nodes({pid}):
        if (node.get_name() in labels and node.get_action_iface()
                and node.get_state_set().contains(Atspi.StateType.CHECKED) == checked):
            return node
    return None


def toggle_login(pid, labels, enabled):
    switch = wait("Start at login switch", lambda: login_switch(pid, labels, not enabled))
    if not switch.do_action(0):
        raise RuntimeError("WebKit could not activate Start at login")
    wait("Start at login switch state", lambda: login_switch(pid, labels, enabled))


def verify_login(bus, pid, panel_pid, watcher, labels, titles, toggle_labels):
    executable = Path(f"/proc/{pid}/exe").resolve(strict=True)
    entry_path = Path(os.environ["XDG_CONFIG_HOME"]) / "autostart" / "Glance Bar.desktop"
    toggle_login(pid, toggle_labels, True)
    wait("registration under XDG_CONFIG_HOME", entry_path.is_file)
    entry = Gio.DesktopAppInfo.new_from_filename(str(entry_path))
    if not entry or entry.get_name() != "Glance Bar":
        raise RuntimeError(f"Invalid autostart entry at {entry_path}")
    print(f"Registered {entry_path.name}: Exec={entry.get_commandline()}", flush=True)
    activate_menu(panel_pid, watcher, labels, "Quit")
    wait("normal process to release its tray item", lambda: registered_item(bus) is None)

    if not entry.launch([], None):
        raise RuntimeError(f"GIO failed to launch the registered login entry: {entry_path}")
    _, _, login_pid = wait("the login process to register its tray item", lambda: registered_item(bus))
    try:
        args = Path(f"/proc/{login_pid}/cmdline").read_bytes().rstrip(b"\0").split(b"\0")
        if login_pid == pid or Path(f"/proc/{login_pid}/exe").resolve(strict=True) != executable or args[1:] != [b"--minimized"]:
            raise RuntimeError(f"Login entry started an unexpected process: PID {login_pid}, arguments {args!r}")
        until = time.monotonic() + 3
        while time.monotonic() < until:
            if visible_window(login_pid):
                raise RuntimeError("The login process displayed the bar before recall")
            os.kill(login_pid, 0)
            time.sleep(0.1)
        activate_menu(panel_pid, watcher, labels, "Show / Recall Status Center")
        xid = wait("the hidden login process to recall its window", lambda: visible_window(login_pid))
        wait("Resident after login recall", lambda: web_view(login_pid, False, titles))
        activate_menu(panel_pid, watcher, labels, "Open Settings")
        wait("Settings in the recalled login process", lambda: web_view(login_pid, True, titles))
        toggle_login(login_pid, toggle_labels, False)
        wait("removal of the autostart entry", lambda: not entry_path.exists())
        if visible_window(login_pid) != xid:
            raise RuntimeError("Disabling autostart changed the visible window")
        print(f"Login PID {login_pid} stayed hidden, recalled XID {xid} with Resident, and removed registration in Settings.", flush=True)
    finally:
        if Path(f"/proc/{login_pid}/exe").resolve() == executable:
            os.kill(login_pid, signal.SIGTERM)


@contextmanager
def restarted_panel(bus, pid, xid, panel_pid, watcher_pid):
    def name_query(method, name):
        return call(bus, "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                    method, GLib.Variant("(s)", (name,)))

    names = ("org.xfce.Panel", "org.kde.StatusNotifierWatcher")
    if tuple(bus_pid(bus, name) for name in names) != (panel_pid, watcher_pid):
        raise RuntimeError("The expected Xfce host does not own the test bus services")
    owners = tuple(name_query("GetNameOwner", name) for name in names)
    command("wmctrl", "-ic", hex(int(xid)))
    wait("window hidden before restarting the host", lambda: not visible_window(pid))
    command("xfce4-panel", "--quit")
    wait("both original D-Bus services to disappear", lambda: not any(name_query("NameHasOwner", name) for name in names))
    panel = subprocess.Popen(["xfce4-panel", "--disable-wm-check"])
    try:
        wait("both replacement D-Bus services", lambda: all(name_query("NameHasOwner", name) for name in names))
        if any(name_query("GetNameOwner", name) == old for name, old in zip(names, owners)):
            raise RuntimeError("A previous D-Bus service still owns the tray host")
        new_watcher = bus_pid(bus, names[1])
        if bus_pid(bus, names[0]) != panel.pid or new_watcher == watcher_pid:
            raise RuntimeError("The replacement panel and watcher PIDs were not observed")
        labels = wait("the original product to register on the replacement host", lambda: tray_menu(bus, pid))
        if visible_window(pid):
            raise RuntimeError("Replacing the panel unexpectedly revealed the hidden window")
        print(f"X11 host restarted while PID {pid}, XID {xid} was hidden: panel {panel_pid} -> {panel.pid}, "
              f"watcher {watcher_pid} -> {new_watcher}. The original process re-registered its menu.", flush=True)
        yield panel.pid, new_watcher, labels
    finally:
        panel.terminate()
        try:
            panel.wait(timeout=5)
        except subprocess.TimeoutExpired:
            panel.kill()
            panel.wait(timeout=5)


def main():
    pid, panel_pid = map(int, sys.argv[1:])
    locales = [json.loads(path.read_text()) for path in (Path(__file__).resolve().parents[1] / "src/i18n").glob("*.json")]
    if not locales:
        raise RuntimeError("Cannot locate the product locales beside the tray observer")
    titles = {locale["settings"]["panel"]["title"] for locale in locales}
    toggle_labels = {locale["settings"]["toggles"]["autostart"]["title"] for locale in locales}
    Atspi.set_timeout(1000, 2000)
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    watcher = bus_pid(bus, "org.kde.StatusNotifierWatcher")
    labels = wait("the app's StatusNotifier menu", lambda: tray_menu(bus, pid))
    xid = wait("the original visible window", lambda: visible_window(pid))
    if len(xid.splitlines()) != 1:
        raise RuntimeError(f"Expected one product window, found {xid!r}")
    wait("the initial WebKit Resident card", lambda: web_view(pid, False, titles))
    print(f"X11 {command('xfce4-panel', '--version').splitlines()[0]}: app PID {pid}, XID {xid}, "
          f"StatusNotifier host PID {watcher}, native menu {labels}", flush=True)
    if os.environ.get("GLANCE_TEST_MISSING_SPACE") == "1":
        if any("space" in line.split()[3:] for line in command("xmodmap", "-pke").splitlines()):
            raise RuntimeError("The fallback test display still maps Space")
        print("The product launched with no Space mapping; exercising its tray fallback.", flush=True)
    else:
        command("wmctrl", "-ic", hex(int(xid)))
        wait("close-to-tray before desktop shortcut", lambda: not visible_window(pid))
        command("xdotool", "key", "--clearmodifiers", "F8")
        time.sleep(0.35)
        if visible_window(pid):
            raise RuntimeError("An unrelated key recalled the hidden window")
        command("xdotool", "key", "--clearmodifiers", "Alt_L+Shift_L+space")
        wait("the original PID and window after Alt+Shift+Space", lambda: visible_window(pid) == xid)
        wait("WebKit Resident after keyboard recall", lambda: web_view(pid, False, titles))
        print(f"Alt+Shift+Space recalled PID {pid}, XID {xid}, with the Resident card visible.", flush=True)

    host = (nullcontext((panel_pid, watcher, labels)) if os.environ.get("GLANCE_TEST_MISSING_SPACE") == "1"
            else restarted_panel(bus, pid, xid, panel_pid, watcher))
    with host as (panel_pid, watcher, labels):
        for label, settings in [("Show / Recall Status Center", False), ("Open Settings", True)]:
            if visible_window(pid):
                command("wmctrl", "-ic", hex(int(xid)))
            wait("close-to-tray", lambda: not visible_window(pid))
            activate_menu(panel_pid, watcher, labels, label)
            wait("the original PID and window after menu activation", lambda: visible_window(pid) == xid)
            wait(f"the WebKit view after {label}", lambda: web_view(pid, settings, titles))
            print(f"{label}: recalled PID {pid}, XID {xid}; WebKit Resident visible, Settings dialog={settings}.", flush=True)

        verify_login(bus, pid, panel_pid, watcher, labels, titles, toggle_labels)


if __name__ == "__main__":
    main()
