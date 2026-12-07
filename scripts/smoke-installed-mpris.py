"""Check an installed Glance Bar WebKit view on the test-owned X11/D-Bus session."""
import json
import os
import subprocess
import sys
import time
from contextlib import ExitStack, contextmanager
from pathlib import Path

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib

TRACKS = {
    "Opening track": "Opening artist",
    "Next track": "Next artist",
    "Other player track": "Other player artist",
}
EXE = "/usr/bin/glance-bar"
LOCALES = [
    json.loads(path.read_text()) for path in (Path(__file__).resolve().parents[1] / "src/i18n").glob("*.json")
]
MEMORY = {locale["metrics"]["memory"] for locale in LOCALES}
TRANSPORT = {locale["media"][key].casefold() for locale in LOCALES for key in ("play", "pause", "previous", "next")}
NOT_FOUND = {locale["notFound"]["title"] for locale in LOCALES}


def read_view(pid, diagnostic=False, extra_fields=None):
    """Restrict the accessibility walk to the installed application's subtree."""
    if os.readlink(f"/proc/{pid}/exe") != EXE:
        raise RuntimeError("The installed product process changed")
    # AT-SPI caches WebKit children. Dispatch its pending events before each
    # walk so a live card replacement cannot leave us reading the old subtree.
    context = GLib.MainContext.default()
    dispatch_until = time.monotonic() + 0.1
    while context.pending() and time.monotonic() < dispatch_until:
        context.iteration(False)
    desktop = Atspi.get_desktop(0)
    labels, buttons = set(), set()
    roots = [desktop.get_child_at_index(i) for i in range(desktop.get_child_count())]
    pending = [app for app in roots if app and app.get_process_id() == pid]
    tree = []
    nodes = 0
    while pending:
        item = pending.pop()
        nodes += 1
        if nodes > 600:
            raise RuntimeError("Unexpectedly large product accessibility tree")
        name = (item.get_name() or "").strip()
        if name:
            labels.add(name)
        role = item.get_role()
        if role in (Atspi.Role.PUSH_BUTTON, Atspi.Role.TOGGLE_BUTTON):
            buttons.add(name.casefold())
        text = item.get_text_iface()
        content = Atspi.Text.get_text(text, 0, -1) or "" if text is not None else ""
        labels.add(content)
        if diagnostic and len(tree) < 32:
            tree.append((item.get_role_name(), name[:70], content[:70]))
            document = item.get_document_iface()
            if document is not None:
                attributes = Atspi.Document.get_document_attributes(document) or {}
                tree.append(("document", {k: v[:100] for k, v in attributes.items() if k.lower() in ("uri", "docurl")}))

        for i in range(item.get_child_count()):
            child = item.get_child_at_index(i)
            if child is not None:
                pending.append(child)
    contents = "\n".join(labels)
    return {
        **(extra_fields(labels, buttons) if extra_fields else {}),
        "nodes": nodes,
        "resident": "CPU" in contents and any(memory in contents for memory in MEMORY),
        "not_found": any(title in contents for title in NOT_FOUND),
        "titles": sorted(title for title in TRACKS if title in labels),
        "artists": sorted(artist for artist in TRACKS.values() if artist in contents),
        "controls": sorted(buttons & TRANSPORT),
        **({"tree": tree} if diagnostic else {}),
    }


def wait_for_view(pid, description, predicate, stable_seconds=0, extra_fields=None):
    deadline = time.monotonic() + 40
    matched_since = None
    last = "waiting for the accessibility tree"
    previous = None
    while time.monotonic() < deadline:
        try:
            last = read_view(pid, extra_fields=extra_fields)
            if last != previous:
                print(f"{description} observation", last, flush=True)
                previous = last
            if last["not_found"]:
                raise RuntimeError(f"Installed app displayed its page-not-found screen: {read_view(pid, diagnostic=True)}")
            if predicate(last):
                if matched_since is None:
                    matched_since = time.monotonic()
                if time.monotonic() - matched_since >= stable_seconds:
                    print(description, last, flush=True)
                    return
            else:
                matched_since = None
        except GLib.Error as error:
            matched_since, last = None, str(error)
        time.sleep(0.3)
    print("Product accessibility tree from the isolated session:", read_view(pid, diagnostic=True), flush=True)
    raise RuntimeError(f"{description}: timed out; last observation {last}")


def expect_player_title(player, bus_name, title):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if player.poll() is not None:
            raise RuntimeError("VLC exited before publishing its fixture")
        result = subprocess.run(
            ["playerctl", f"--player={bus_name}", "metadata", "xesam:title"],
            capture_output=True, text=True, timeout=3, check=False,
        )
        if result.returncode == 0 and result.stdout.strip() == title:
            state = subprocess.run(
                ["playerctl", f"--player={bus_name}", "status"], capture_output=True,
                text=True, timeout=3, check=False,
            )
            if state.returncode == 0 and state.stdout.strip() == "Playing":
                print(f"{bus_name} is playing {title} on the private MPRIS bus.", flush=True)
                return
        time.sleep(0.2)
    raise RuntimeError("VLC did not publish the known fixture title")


def make_track(directory, title):
    fixture = directory / f"{title}.flac"
    subprocess.run([
        "ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono",
        "-t", "60", "-metadata", f"title={title}", "-metadata", f"artist={TRACKS[title]}", str(fixture),
    ], check=True, timeout=15)
    return fixture


@contextmanager
def playing(fixture):
    with subprocess.Popen([
        "vlc", "--intf=dummy", "--extraintf=dbus", "--no-one-instance", "--no-video",
        "--aout=dummy", "--loop", str(fixture),
    ], stdin=subprocess.DEVNULL) as player:
        try:
            yield player
        finally:
            player.terminate()
            try:
                player.wait(timeout=4)
            except subprocess.TimeoutExpired:
                player.kill()


def expect_media_card(pid, title):
    wait_for_view(
        pid, f"Read-only Media card for {title}",
        lambda view: view["titles"] == [title] and view["artists"] == [TRACKS[title]]
        and not view["resident"] and not view["controls"],
        stable_seconds=1,
    )


def resident(view):
    return view["resident"] and not view["titles"] and not view["artists"] and not view["controls"]


def main():
    pid = int(sys.argv[1])
    Atspi.set_timeout(1500, 3000)

    wait_for_view(pid, "Initial Resident card", resident)
    directory = Path(os.environ["XDG_RUNTIME_DIR"])
    fixtures = {title: make_track(directory, title) for title in TRACKS}
    # Start the second player after the first owns the well-known MPRIS name.
    # Keep it alive while the first exits so the handoff reaches the same view.
    with ExitStack() as players:
        with playing(fixtures["Opening track"]) as first:
            expect_player_title(first, "vlc", "Opening track")
            expect_media_card(pid, "Opening track")
            second = players.enter_context(playing(fixtures["Other player track"]))
            expect_player_title(second, f"vlc.instance{second.pid}", "Other player track")
            subprocess.run(["playerctl", "--player=vlc", "open", fixtures["Next track"].as_uri()],
                           check=True, timeout=3)
            expect_player_title(first, "vlc", "Next track")
            expect_media_card(pid, "Next track")
        expect_media_card(pid, "Other player track")

    # Resident normally alternates with live media after eight seconds. Observe
    # beyond that interval to distinguish withdrawal from a routine rotation.
    wait_for_view(pid, "Resident after both VLC players exit", resident, stable_seconds=10)

    if os.environ.get("DESKTOP_PREVIEW") == "1":
        from linux_preview_observations import exercise_quiet_mode_and_download
        exercise_quiet_mode_and_download(pid, wait_for_view, LOCALES)


if __name__ == "__main__":
    main()
