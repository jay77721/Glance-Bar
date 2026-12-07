"""Exercise quiet mode and a real Chromium transfer against the installed webview."""
import os
import subprocess
from pathlib import Path


def exercise_quiet_mode_and_download(pid, wait_for_view, locales):
    focus = {loc["aggregation"]["focusMode"] for loc in locales}
    ended = {loc["aggregation"]["focusSessionEnded"] for loc in locales}
    downloads = [loc["download"]["observation"] for loc in locales]
    # The fixture creates one transfer. Chinese uses the "other" plural
    # category even for one, while English uses "one".
    active_titles = {
        copy["active"][form].replace("{{count}}", "1")
        for copy in downloads
        for form in ("title_one", "title_other")
    }
    ended_titles = {copy["ended_unknown"]["title"] for copy in downloads}
    controls = {loc["focus"]["stop"].casefold() for loc in locales}
    controls.update(loc["download"][action].casefold() for loc in locales
                    for action in ("pause", "resume", "cancel"))

    def fields(labels, buttons):
        return {
            "focus": bool(focus & labels),
            "focus_ended": bool(ended & labels),
            "downloading": bool(active_titles & labels),
            "download_ended": bool(ended_titles & labels),
            "unexpected_controls": sorted(controls & buttons),
        }

    def expect(description, field):
        wait_for_view(pid, description, lambda view: view[field] and not view["unexpected_controls"],
                      extra_fields=fields)

    def banners(value):
        subprocess.run(["gsettings", "set", "org.gnome.desktop.notifications", "show-banners", value],
                       check=True, timeout=4)

    try:
        banners("false")
        expect("Read-only Focus after disabling GNOME notification banners", "focus")
    finally:
        banners("true")
    expect("Focus ended after restoring notification banners", "focus_ended")
    expect("Resident after Focus ended", "resident")

    fixture = Path(__file__).with_name("preview-chromium-transfer.mjs")
    with subprocess.Popen(["node", str(fixture), os.environ["GLANCE_PREVIEW_DOWNLOAD_DIR"]],
                          stdin=subprocess.PIPE, text=True) as browser:
        try:
            def browser_download_visible(view):
                status = browser.poll()
                if status is not None:
                    raise RuntimeError(f"Chromium transfer exited before observation with status {status}")
                return view["downloading"] and not view["unexpected_controls"]

            wait_for_view(pid, "Read-only Download for an in-progress Chromium transfer",
                          browser_download_visible, extra_fields=fields)
            browser.communicate("\n", timeout=15)
            if browser.returncode:
                raise RuntimeError(f"Chromium transfer returned {browser.returncode}")
            expect("Download ended with unknown outcome", "download_ended")
            expect("Resident after the download observation expired", "resident")
        finally:
            if browser.poll() is None:
                browser.kill()
                browser.wait(timeout=5)
