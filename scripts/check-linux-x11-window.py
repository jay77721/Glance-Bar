"""Compare Glance Bar and a test-owned GTK window on an isolated Openbox display."""
import contextlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib, Gtk


def run(*args):
    return subprocess.check_output(args, text=True, timeout=3).strip()


@contextlib.contextmanager
def owned_process(*args):
    child = subprocess.Popen(args, stdin=subprocess.DEVNULL)
    try:
        yield child
    finally:
        child.terminate()
        try:
            child.wait(timeout=4)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait(timeout=4)


def wait(label, observe):
    until = time.monotonic() + 9
    while time.monotonic() < until:
        try:
            if result := observe():
                print(label, flush=True)
                return result
        except (subprocess.CalledProcessError, GLib.Error, json.JSONDecodeError):
            pass
        time.sleep(0.12)
    raise RuntimeError(f"Timed out: {label}")


def window_for(pid):
    for line in run("wmctrl", "-lp").splitlines():
        fields = line.split(maxsplit=4)
        if len(fields) >= 3 and fields[2] == str(pid):
            return fields[0]
    return None


def has_state(window, state):
    return state in run("xprop", "-id", window, "_NET_WM_STATE").split(" = ")[-1].split(", ")


def window_order(overlay, peer, above):
    stack = [int(x, 16) for x in re.findall(r"0x[0-9a-f]+", run("xprop", "-root", "_NET_CLIENT_LIST_STACKING"))]
    top, lower = (int(overlay, 16), int(peer, 16)) if above else (int(peer, 16), int(overlay, 16))
    return top in stack and lower in stack and stack.index(top) > stack.index(lower)


def expect_overlay(overlay, peer, above):
    state, opposite = ("ABOVE", "BELOW") if above else ("BELOW", "ABOVE")
    wait(f"Observed {state} and matching stacking against the second window", lambda: (
        has_state(overlay, "_NET_WM_STATE_" + state)
        and not has_state(overlay, "_NET_WM_STATE_" + opposite)
        and window_order(overlay, peer, above)
    ))


def find_node(pid, predicate):
    context = GLib.MainContext.default()
    for _ in range(64):
        if not context.iteration(False):
            break
    desktop = Atspi.get_desktop(0)
    roots = [desktop.get_child_at_index(i) for i in range(desktop.get_child_count())]
    pending = [node for node in roots if node and node.get_process_id() == pid]
    while pending:
        node = pending.pop()
        if predicate(node):
            return node
        pending.extend(child for index in range(node.get_child_count())
                       if (child := node.get_child_at_index(index)) is not None)
    return None


def open_settings(pid, window):
    run("wmctrl", "-ia", window)
    wait("The bar owns input focus", lambda: int(run("xdotool", "getactivewindow")) == int(window, 16))
    run("xdotool", "mousemove", "--window", window, "35", "28", "click", "3")
    item = wait("Opened the product context menu", lambda: find_node(pid, lambda node: (
        node.get_role() == Atspi.Role.MENU_ITEM and node.get_name() == "Open Settings"
        and node.get_state_set().contains(Atspi.StateType.SHOWING))))
    if not Atspi.Action.do_action(item, 0):
        raise RuntimeError("GTK did not activate Open Settings")


def toggle(pid, label, key, expected, settings):
    control = wait(f"Located {label} in Settings", lambda: find_node(pid, lambda node: (
        node.get_name() == label and node.get_role() != Atspi.Role.CHECK_MENU_ITEM
        and node.get_action_iface() is not None)))
    if not Atspi.Action.do_action(control, 0):
        raise RuntimeError(f"The Settings control did not activate {label}")
    wait(f"{label} persisted as {expected}", lambda: settings.exists()
         and json.loads(settings.read_text())[key] is expected)


def exercise(binary):
    settings = Path(os.environ["XDG_CONFIG_HOME"]) / "com.glance.bar/status-center-preferences.json"
    settings.parent.mkdir(parents=True)
    settings.write_text(json.dumps({"language": "en", "alwaysFloat": True, "avoidFullscreen": True, "lockPosition": False}))
    run("gdbus", "call", "--session", "--dest", "org.a11y.Bus", "--object-path", "/org/a11y/bus",
        "--method", "org.freedesktop.DBus.Properties.Set", "org.a11y.Status", "IsEnabled", "<true>")
    Atspi.set_timeout(1200, 2400)
    with contextlib.ExitStack() as processes:
        processes.enter_context(owned_process("openbox"))
        wait("Openbox owns the test display", lambda: "Openbox" in run("wmctrl", "-m"))
        app = processes.enter_context(owned_process(binary))
        overlay = wait("Located the product by its PID", lambda: window_for(app.pid))
        wait("Resident CPU metric rendered in the product webview",
             lambda: find_node(app.pid, lambda node: (node.get_name() or "").startswith("CPU")))
        secondary = processes.enter_context(owned_process(sys.executable, __file__, "--peer"))
        peer = wait("Located the second GTK window by its PID", lambda: window_for(secondary.pid))
        geometry = dict(line.split("=", 1) for line in run("xdotool", "getwindowgeometry", "--shell", overlay).splitlines())
        run("wmctrl", "-ir", peer, "-e", f"0,{geometry['X']},{geometry['Y']},420,200")
        run("wmctrl", "-ia", peer)
        expect_overlay(overlay, peer, True)
        wait("Utility window type applied", lambda: "_NET_WM_WINDOW_TYPE_UTILITY" in run(
            "xprop", "-id", overlay, "_NET_WM_WINDOW_TYPE"))

        run("wmctrl", "-ia", peer)
        run("wmctrl", "-ir", peer, "-b", "add,fullscreen")
        wait("The active peer entered fullscreen", lambda: has_state(peer, "_NET_WM_STATE_FULLSCREEN")
             and int(run("xprop", "-root", "_NET_ACTIVE_WINDOW").split()[-1], 16) == int(peer, 16))
        expect_overlay(overlay, peer, False)
        run("wmctrl", "-ir", peer, "-b", "remove,fullscreen")
        wait("Peer left fullscreen", lambda: not has_state(peer, "_NET_WM_STATE_FULLSCREEN"))
        expect_overlay(overlay, peer, True)

        open_settings(app.pid, overlay)
        toggle(app.pid, "Always Float", "alwaysFloat", False, settings)
        expect_overlay(overlay, peer, False)
        toggle(app.pid, "Always Float", "alwaysFloat", True, settings)
        expect_overlay(overlay, peer, True)
        toggle(app.pid, "Avoid Fullscreen", "avoidFullscreen", False, settings)
        toggle(app.pid, "Always Float", "alwaysFloat", False, settings)
        expect_overlay(overlay, peer, False)
        toggle(app.pid, "Always Float", "alwaysFloat", True, settings)
        expect_overlay(overlay, peer, True)
        run("wmctrl", "-ia", peer)
        run("wmctrl", "-ir", peer, "-b", "add,fullscreen")
        wait("Peer entered fullscreen with avoidance disabled", lambda: has_state(peer, "_NET_WM_STATE_FULLSCREEN"))
        # Give the product at least two 700ms polling intervals to react.
        # Openbox decides where its active fullscreen layer sits. The bar
        # should keep its ABOVE request throughout this preference setting.
        until = time.monotonic() + 2.1
        while time.monotonic() < until:
            if not has_state(overlay, "_NET_WM_STATE_ABOVE") or has_state(overlay, "_NET_WM_STATE_BELOW"):
                raise RuntimeError("The product parked despite disabled fullscreen avoidance")
            time.sleep(0.15)
        print("Disabled avoidance preserved the floating request throughout fullscreen", flush=True)


if __name__ == "__main__":
    if sys.argv[1] == "--peer":
        window = Gtk.Window(title="Glance X11 validation peer")
        window.set_default_size(450, 250)
        window.show()
        Gtk.main()
    else:
        exercise(sys.argv[1])
