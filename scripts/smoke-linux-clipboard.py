"""Observe real GTK clipboard changes in a packaged Glance Bar on a private X11 display."""

import argparse
import json
import multiprocessing
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen


def clipboard_owner(commands):
    import gi
    gi.require_version("Gtk", "3.0")
    from gi.repository import Gdk, GdkPixbuf, GLib, Gtk

    clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
    prefix = "glance-private-copy-" + secrets.token_hex(16)
    clipboard.set_text(prefix + "baseline", -1)
    commands.send(True)

    def update():
        if commands.poll():
            suffix = commands.recv()
            if suffix is None:
                clipboard.clear()
            elif suffix == "bitmap":
                image = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, False, 8, 4, 4)
                image.fill(0x665544ff)
                clipboard.set_image(image)
            else:
                clipboard.set_text(prefix + suffix, -1)
            commands.send(True)
        return True

    GLib.timeout_add(20, update)
    Gtk.main()


def wait_for(description, check, timeout=12):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.08)
    raise RuntimeError("Timed out waiting for " + description)


def observe(binary, driver_path):
    parent, child = multiprocessing.Pipe()
    owner = multiprocessing.Process(target=clipboard_owner, args=(child,))
    owner.start()
    driver = None
    session = None
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]

    def request(method, route, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = Request(f"http://127.0.0.1:{port}{route}", data=data, method=method,
                      headers={"Content-Type": "application/json"})
        with urlopen(req, timeout=20) as reply:
            return json.load(reply)["value"]

    def execute(script, asynchronous=False):
        route = "async" if asynchronous else "sync"
        return request("POST", f"{session}/execute/{route}", {"script": script, "args": []})

    def sample():
        # Keep fixture bytes in the private selection. Return only bounded facts to the test.
        state = execute("""
            const text = document.body.innerText;
            const marker = "glance-private-copy-";
            const attributes = ["aria-label", "title", "alt", "value"];
            const leak = text.includes(marker) || Array.from(document.querySelectorAll("*")).some(
              el => attributes.some(name => el.getAttribute(name)?.includes(marker)));
            return { resident: text.includes("CPU") && /Memory|内存/.test(text),
              copied: /Copied|已复制/.test(text), leak,
              events: window.clipboardSmokeEvents };
        """)
        assert not state["leak"], "Fixture text appeared in the product UI"
        assert all(item["valid"] for item in state["events"]), "Unexpected clipboard event fields"
        return state

    def copy(value):
        parent.send(value)
        assert parent.poll(3) and parent.recv()

    def copied(count):
        state = sample()
        return state["events"][-1]["at"] if state["copied"] and len(state["events"]) == count else None

    def quiet(count, seconds):
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            assert len(sample()["events"]) == count
            time.sleep(0.1)

    def ready():
        try:
            return request("GET", "/status")
        except URLError:
            return False

    try:
        assert parent.poll(6) and parent.recv(), "GTK clipboard owner did not initialize"
        driver = subprocess.Popen([driver_path, "--host=127.0.0.1", f"--port={port}"])
        wait_for("WebKitWebDriver", ready)
        session = "/session/" + request("POST", "/session", {"capabilities": {"alwaysMatch": {
            "webkitgtk:browserOptions": {"binary": binary, "args": []}
        }}})["sessionId"]
        assert execute("""
            const done = arguments[0], ipc = window.__TAURI_INTERNALS__;
            window.clipboardSmokeEvents = [];
            ipc.invoke("plugin:event|listen", {event:"status-center://clipboard-changed",
              target:{kind:"Any"}, handler:ipc.transformCallback(({payload}) => {
                const valid = Object.keys(payload).length === 1 && Number.isSafeInteger(payload.copiedAt)
                  && payload.copiedAt > 0;
                window.clipboardSmokeEvents.push({valid, at:valid ? payload.copiedAt : null});
              })}).then(() => done(true), () => done(false));
        """, asynchronous=True)
        wait_for("Resident", lambda: sample()["resident"])
        quiet(0, 2)
        assert not sample()["copied"]
        copy("a")
        first = wait_for("first Copied notice", lambda: copied(1))
        time.sleep(2)
        copy("b")
        second = wait_for("renewed Copied notice", lambda: copied(2))
        assert second > first
        copy("b")
        quiet(2, max(0, first / 1000 + 5.3 - time.time()))
        assert sample()["copied"], "Renewed notice expired at its original deadline"
        wait_for("expiry to Resident", lambda: sample()["resident"])
        elapsed = time.time() - second / 1000
        assert 4.8 <= elapsed < 7, f"Unexpected renewed notice duration: {elapsed:.3f} seconds"
        copy(None)
        quiet(2, 1.2)
        assert sample()["resident"] and not sample()["copied"]
        copy("b")
        third = wait_for("one new notice after the observed clear", lambda: copied(3))
        assert third > second
        copy("bitmap")
        quiet(3, 1.2)
        print(f"PASS: baseline, clear and bitmap silent; identical copy quiet; renewal survived the original "
              f"deadline and expired in {elapsed:.3f}s. Recopy after clear emitted a third timestamp. "
              "All three native payloads contained only copiedAt; no fixture text appeared in the sampled UI.")
    finally:
        try:
            if session:
                request("DELETE", session)
        finally:
            if driver:
                driver.terminate()
                driver.wait(timeout=5)
            owner.terminate()
            owner.join(5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("--driver", default="WebKitWebDriver")
    parser.add_argument("--private-session", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    binary = str(args.binary.resolve(strict=True))
    driver = shutil.which(args.driver)
    if not driver:
        parser.error("WebKitWebDriver is required")
    if args.private_session:
        observe(binary, driver)
        return
    with tempfile.TemporaryDirectory(prefix="glance-clipboard-") as profile:
        env = os.environ.copy()
        for key, name in {"HOME": "home", "XDG_CONFIG_HOME": "config", "XDG_DATA_HOME": "data",
                          "XDG_CACHE_HOME": "cache", "XDG_RUNTIME_DIR": "runtime"}.items():
            directory = Path(profile, name)
            directory.mkdir(mode=0o700)
            env[key] = str(directory)
        env.update(GDK_BACKEND="x11", TAURI_WEBVIEW_AUTOMATION="true", WEBKIT_DISABLE_DMABUF_RENDERER="1")
        subprocess.run(["xvfb-run", "-a", "--server-args=-screen 0 1280x800x24", "dbus-run-session",
                        "--", sys.executable, __file__, binary, "--driver", driver, "--private-session"],
                       env=env, check=True, timeout=90)


if __name__ == "__main__":
    main()
