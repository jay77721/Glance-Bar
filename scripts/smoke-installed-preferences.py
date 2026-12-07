"""Round-trip the installed product's language and lock preference on the private X11 desktop."""
import json
import os
from pathlib import Path
import runpy
import signal
import subprocess
import sys

import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, Gio

tray = runpy.run_path(str(Path(__file__).with_name("smoke-installed-tray.py")))
command, wait = tray["command"], tray["wait"]
locales = {path.stem: json.loads(path.read_text())["settings"] for path in
           (Path(__file__).resolve().parents[1] / "src/i18n").glob("*.json")}
menus = {"en": ["Show / Recall Status Center", "Open Settings", "Quit"],
         "zh-CN": ["显示 / 召回状态中心", "打开设置", "退出"]}


def find(pid, label, menu=False):
    for node in tray["nodes"]({pid}):
        if (node.get_name() == label and node.get_action_iface() is not None
                and (node.get_role() == Atspi.Role.CHECK_MENU_ITEM) == menu
                and (not menu or node.get_state_set().contains(Atspi.StateType.SHOWING))):
            return node
    return None


def click(node):
    if not Atspi.Action.do_action(node, 0):
        raise RuntimeError("The native or WebKit control did not activate")


def wait_for_view(pid, language, visible=True):
    titles = ({locales[language]["panel"]["title"]} if visible
              else {locale["panel"]["title"] for locale in locales.values()})
    wait("localized WebKit Settings" if visible else "WebKit Resident",
         lambda: tray["web_view"](pid, visible, titles))


def select_language(bus, pid, language):
    label = locales[language]["language"][language]
    click(wait("language selector", lambda: find(pid, label)))
    wait("localized native tray menu", lambda: tray["tray_menu"](bus, pid) == menus[language])
    wait_for_view(pid, language)


def close_settings(pid, language):
    click(wait("close Settings", lambda: find(pid, locales[language]["panel"]["closeLabel"])))
    wait_for_view(pid, language, False)


def window_size(xid):
    geometry = dict(row.split("=", 1) for row in command("xdotool", "getwindowgeometry", "--shell", xid).splitlines())
    return (geometry["WIDTH"], geometry["HEIGHT"])


def native_lock(pid, xid, size, language, expected, toggle):
    wait("native compact window after closing Settings", lambda: window_size(xid) == size)
    command("wmctrl", "-ia", hex(int(xid)))
    wait("product input focus", lambda: command("xdotool", "getactivewindow") == xid)
    command("xdotool", "mousemove", "--window", xid, "35", "28", "click", "3")
    label = locales[language]["toggles"]["lockPosition"]["title"]
    control = wait("localized native lock item", lambda: find(pid, label, menu=True))
    actions = {node.get_name() for node in tray["nodes"]({pid})
               if node.get_role() == Atspi.Role.MENU_ITEM and node.get_state_set().contains(Atspi.StateType.SHOWING)}
    if not set(menus[language][1:]).issubset(actions):
        raise RuntimeError("The native Open Settings and Quit rows did not use the selected language")
    if control.get_state_set().contains(Atspi.StateType.CHECKED) != expected:
        raise RuntimeError("The native lock item did not match the saved preference")
    if toggle:
        click(control)
    else:
        command("xdotool", "key", "Escape")


def observe(pid, panel, desktop):
    Atspi.set_timeout(1000, 2000)
    executable = Path(f"/proc/{pid}/exe").resolve(strict=True)
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    watcher = tray["bus_pid"](bus, "org.kde.StatusNotifierWatcher")
    path = Path(os.environ["XDG_CONFIG_HOME"]) / "com.glance.bar/status-center-preferences.json"

    def saved(language, locked):
        if not path.exists():
            return False
        value = json.loads(path.read_text())
        return value.get("language") == language and value.get("lockPosition") is locked

    def open_settings(product, labels):
        tray["activate_menu"](panel, watcher, labels, labels[1])

    original = wait("original XID", lambda: tray["visible_window"](pid))
    original_size = window_size(original)
    labels = wait("published tray menu", lambda: tray["tray_menu"](bus, pid))
    open_settings(pid, labels)
    select_language(bus, pid, "en")
    select_language(bus, pid, "zh-CN")
    lock_label = locales["zh-CN"]["toggles"]["lockPosition"]["title"]
    lock = wait("WebKit lock switch", lambda: find(pid, lock_label))
    if not lock.get_state_set().contains(Atspi.StateType.CHECKED):
        click(lock)
    wait("saved Chinese language and enabled lock", lambda: saved("zh-CN", True))
    close_settings(pid, "zh-CN")
    native_lock(pid, original, original_size, "zh-CN", True, toggle=False)

    tray["activate_menu"](panel, watcher, menus["zh-CN"], menus["zh-CN"][2])
    wait("original executable exit", lambda: not Path(f"/proc/{pid}/exe").exists())
    wait("release of original tray item", lambda: tray["registered_item"](bus) is None)
    # The launched app inherits the desktop launcher’s stdout and stderr.
    subprocess.run(["gio", "launch", desktop], check=True, timeout=5)
    _, _, replacement = wait("relaunch from desktop entry", lambda: tray["registered_item"](bus))
    if replacement == pid or Path(f"/proc/{replacement}/exe").resolve(strict=True) != executable:
        raise RuntimeError("The desktop entry did not relaunch the same installed executable")

    try:
        new_xid = wait("relaunch XID", lambda: tray["visible_window"](replacement))
        wait_for_view(replacement, "zh-CN", False)
        size = window_size(new_xid)
        wait("restored Chinese tray", lambda: tray["tray_menu"](bus, replacement) == menus["zh-CN"])
        open_settings(replacement, menus["zh-CN"])
        wait_for_view(replacement, "zh-CN")
        lock = wait("restored WebKit lock", lambda: find(replacement, lock_label))
        if not lock.get_state_set().contains(Atspi.StateType.CHECKED):
            raise RuntimeError("The relaunched Settings switch lost its lock state")
        close_settings(replacement, "zh-CN")
        native_lock(replacement, new_xid, size, "zh-CN", True, toggle=True)
        wait("native lock toggle persisted", lambda: saved("zh-CN", False))
        open_settings(replacement, menus["zh-CN"])
        wait_for_view(replacement, "zh-CN")
        lock = wait("updated WebKit lock", lambda: find(replacement, lock_label))
        if lock.get_state_set().contains(Atspi.StateType.CHECKED):
            raise RuntimeError("Settings did not reflect the native menu's lock change")
        select_language(bus, replacement, "en")
        wait("saved English and unlocked preferences", lambda: saved("en", False))
        close_settings(replacement, "en")
        native_lock(replacement, new_xid, size, "en", False, toggle=False)
        print(f"Installed X11 preference round trip: PID {pid} -> {replacement}. Chinese tray, Settings, "
              "and native Lock Position survived Quit and desktop-entry relaunch. English and unlocked restored.", flush=True)
    except BaseException:
        if Path(f"/proc/{replacement}/exe").resolve() == executable:
            os.kill(replacement, signal.SIGTERM)
        raise


if __name__ == "__main__":
    observe(int(sys.argv[1]), int(sys.argv[2]), sys.argv[3])
