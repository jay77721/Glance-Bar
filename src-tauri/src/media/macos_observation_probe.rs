//! Interactive-session experiment using the same ungated framework read as the provider.
//! Only synthetic marker comparisons leave this process.

use super::now_playing::read_status_impl;
use std::fs;
use std::path::Path;
use std::process::{Child, Command};
use std::time::{Duration, Instant};

struct Publisher(Child);

impl Drop for Publisher {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

struct Sample {
    controls: [bool; 3],
    saw_marker: bool,
    saw_playing: bool,
    stale_after_exit: bool,
}

fn sample_publisher(dir: &Path, slot: &str) -> Sample {
    let title = format!("Glance probe {slot} {}", crate::unix_time_ms());
    let ready_file = dir.join(format!("{slot}.ready"));
    let executable = dir.join(format!("{slot}.app/Contents/MacOS/Player"));
    let mut child = Publisher(
        Command::new(executable)
            .arg(&title)
            .arg(&ready_file)
            .arg(dir.join("silence.wav"))
            .spawn()
            .expect("start fixture player"),
    );
    let deadline = Instant::now() + Duration::from_secs(15);
    while !ready_file.exists() {
        assert!(
            child.0.try_wait().unwrap().is_none(),
            "fixture stopped before reporting readiness"
        );
        assert!(Instant::now() < deadline, "fixture readiness timed out");
        std::thread::sleep(Duration::from_millis(100));
    }
    let controls: [u8; 3] = fs::read(ready_file)
        .unwrap()
        .try_into()
        .expect("three publisher controls");
    let controls = controls.map(|value| match value {
        b'1' => true,
        b'0' => false,
        _ => panic!("invalid publisher control result"),
    });
    let deadline = Instant::now() + Duration::from_secs(4);
    let mut saw_marker = false;
    let mut saw_playing = false;
    while Instant::now() < deadline {
        let status = read_status_impl(crate::unix_time_ms());
        if status.title == title {
            saw_marker = true;
            saw_playing |= status.available && status.playback_status == "playing";
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    assert!(
        child.0.try_wait().unwrap().is_none(),
        "fixture exited during observation"
    );
    drop(child);
    // A player disappearing is a normal end condition. Give the service time to refresh.
    std::thread::sleep(Duration::from_secs(2));
    Sample {
        controls,
        saw_marker,
        saw_playing,
        stale_after_exit: read_status_impl(crate::unix_time_ms()).title == title,
    }
}

#[test]
#[ignore = "requires two bundled playback fixtures, run scripts/qa-macos-now-playing.sh"]
fn external_players() {
    let root = std::env::var_os("GLANCE_MACOS_PROBE_DIR").expect("missing probe directory");
    let dir = Path::new(&root);
    let samples = ["A", "B"].map(|slot| sample_publisher(dir, slot));
    let mut report = String::new();
    for (i, sample) in samples.iter().enumerate() {
        let [playing_audio, local_marker, local_playing] = sample.controls;
        report.push_str(&format!(
            "publisher={} playing_audio={playing_audio} local_marker={local_marker} local_playing={local_playing} peer_saw_marker={} peer_saw_playing={} stale_after_exit={}\n",
            i + 1, sample.saw_marker, sample.saw_playing, sample.stale_after_exit
        ));
    }
    let outcome = if samples.iter().any(|s| s.controls.contains(&false)) {
        "inconclusive-publisher-control"
    } else if samples.iter().any(|s| s.stale_after_exit) {
        "stale-after-exit"
    } else if samples.iter().all(|s| s.saw_playing) {
        "observed-both"
    } else if samples.iter().any(|s| s.saw_marker) {
        "partial-observation"
    } else {
        "neither-observed"
    };
    report.push_str(&format!("outcome={outcome}\n"));
    print!("{report}");
    fs::write(dir.join("result.txt"), report).expect("write the probe report");
}
