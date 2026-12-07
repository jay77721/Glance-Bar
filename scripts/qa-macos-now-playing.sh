#!/usr/bin/env bash
# Run in an isolated macOS login session. Two helper apps play a silent WAV and
# publish disposable Now Playing metadata while the native Glance Bar reader samples it.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo 'This check requires macOS.' >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GLANCE_MACOS_PROBE_DIR="$work"
xcrun swiftc scripts/fixtures/MacNowPlayingPublisher.swift -o "$work/Player"
python3 - "$work" <<'PY'
from pathlib import Path
import plistlib
import shutil
import sys
import wave

root = Path(sys.argv[1])
with wave.open(str(root / "silence.wav"), "wb") as sound:
    sound.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
    sound.writeframes(bytes(16000 * 2 * 2))
for slot in ("A", "B"):
    contents = root / f"{slot}.app" / "Contents"
    (contents / "MacOS").mkdir(parents=True)
    shutil.copy2(root / "Player", contents / "MacOS" / "Player")
    with (contents / "Info.plist").open("wb") as info:
        plistlib.dump({
            "CFBundleExecutable": "Player",
            "CFBundleIdentifier": f"com.glance.bar.probe.player-{slot.lower()}",
            "CFBundleName": f"Glance Probe {slot}",
            "CFBundlePackageType": "APPL",
            "CFBundleVersion": "1",
            "LSUIElement": True,
        }, info)
PY
for slot in A B; do
    codesign --force --sign - "$work/$slot.app"
done
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib \
    media::macos::observation_probe::external_players -- --exact --ignored --nocapture
# cargo exits successfully even if the test filter matches nothing.
if [[ ! -s "$work/result.txt" ]]; then
    echo 'The native external_players test did not produce an observation.' >&2
    exit 1
fi
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    {
        echo '### Public macOS Now Playing observation'
        echo 'Two distinct controlled publisher apps were started and stopped in sequence.'
        echo '~~~'
        cat "$work/result.txt"
        echo '~~~'
    } >> "$GITHUB_STEP_SUMMARY"
fi
