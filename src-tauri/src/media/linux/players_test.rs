// Runs only via scripts/test-linux-mpris.sh on its own session bus.
use super::MediaMonitor;
use crate::types::MediaSessionStatus;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};

struct ManagedChild(Child);

impl ManagedChild {
    fn player(file: &Path) -> Self {
        Self(
            Command::new("vlc")
                .args([
                    "--intf=dummy",
                    "--extraintf=dbus",
                    "--no-one-instance",
                    "--no-video",
                    "--aout=dummy",
                    "--loop",
                ])
                .arg(file)
                .stdin(Stdio::null())
                .spawn()
                .expect("start VLC"),
        )
    }
    fn private_bus(dir: &Path) -> Self {
        let address = format!("unix:path={}", dir.join("session-bus").display());
        assert_eq!(std::env::var("DBUS_SESSION_BUS_ADDRESS").unwrap(), address);
        let child = Self(
            Command::new("dbus-daemon")
                .args([
                    "--session",
                    "--nofork",
                    "--nopidfile",
                    &format!("--address={address}"),
                ])
                .spawn()
                .expect("start private D-Bus daemon"),
        );
        let deadline = Instant::now() + Duration::from_secs(5);
        while !dir.join("session-bus").exists() {
            assert!(Instant::now() < deadline, "private bus did not start");
            thread::sleep(Duration::from_millis(50));
        }
        child
    }

    fn signal(&self, signal: &str) {
        assert!(Command::new("kill")
            .args([signal, &self.0.id().to_string()])
            .status()
            .unwrap()
            .success());
    }
}

impl Drop for ManagedChild {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn await_track(player: &str, title: &str) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        let output = Command::new("playerctl")
            .args(["--player", player, "metadata", "xesam:title"])
            .output()
            .unwrap();
        if String::from_utf8_lossy(&output.stdout).trim() == title {
            return;
        }
        thread::sleep(Duration::from_millis(100));
    }
    panic!("{player} did not expose track {title}");
}

fn next_matching(
    rx: &mpsc::Receiver<MediaSessionStatus>,
    label: &str,
    predicate: impl Fn(&MediaSessionStatus) -> bool,
) -> MediaSessionStatus {
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        let status = rx
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .unwrap_or_else(|_| panic!("timed out awaiting {label}"));
        assert!(!status.controllable);
        if predicate(&status) {
            println!(
                "observed {label}: state={}, code={}",
                status.playback_status, status.code
            );
            return status;
        }
    }
}

#[test]
#[ignore = "requires the private D-Bus session and VLC fixtures from scripts/test-linux-mpris.sh"]
fn observes_two_players_and_recovers() {
    let dir = PathBuf::from(std::env::var_os("GLANCE_MPRIS_FIXTURES").expect("private fixtures"));
    let mut bus = ManagedChild::private_bus(&dir);
    let first = ManagedChild::player(&dir.join("first.flac"));
    await_track("vlc", "first");

    let shutdown = Arc::new(AtomicBool::new(false));
    let (tx, rx) = mpsc::channel();
    let (monitor, worker) = MediaMonitor::start(Arc::clone(&shutdown), move |status| {
        let _ = tx.send(status.clone());
    });
    let worker = worker.expect("validation build must start its worker");
    let initial = tauri::async_runtime::block_on(monitor.current_status());
    assert!(initial.available && !initial.controllable);
    assert_eq!(initial.title, "first");
    let first_event = next_matching(&rx, "already playing", |s| s.title == "first");
    assert_eq!(initial.checked_at, first_event.checked_at);
    assert_eq!(first_event.playback_status, "playing");
    assert_eq!(first_event.artist, "MPRIS fixture");

    let second = ManagedChild::player(&dir.join("second.flac"));
    await_track(&format!("vlc.instance{}", second.0.id()), "second");
    let uri = format!("file://{}", dir.join("changed.flac").display());
    assert!(Command::new("playerctl")
        .args(["--player=vlc", "open", &uri])
        .status()
        .unwrap()
        .success());
    let changed = next_matching(&rx, "track change in the selected player", |s| {
        s.title == "changed" && s.code == "available"
    });
    assert!(changed.position_ms.is_some());
    assert!((59_900..=60_100).contains(&changed.duration_ms.unwrap()));
    assert!(Command::new("playerctl")
        .args(["--player=vlc", "pause"])
        .status()
        .unwrap()
        .success());
    next_matching(&rx, "pause", |s| {
        s.title == "changed" && s.playback_status == "paused"
    });

    first.signal("-STOP");
    let hung_at = Instant::now();
    next_matching(&rx, "unresponsive player", |s| {
        !s.available && ["no-status", "provider-failed"].contains(&s.code)
    });
    assert!(hung_at.elapsed() < Duration::from_secs(5));
    first.signal("-CONT");
    next_matching(&rx, "recovered player", |s| {
        s.title == "changed" && s.playback_status == "paused"
    });

    drop(first);
    next_matching(&rx, "remaining player", |s| s.title == "second");
    drop(second);
    next_matching(&rx, "last player exited", |s| {
        !s.available && s.code == "no-session"
    });
    bus.signal("-TERM");
    assert!(bus.0.wait().unwrap().success());
    next_matching(&rx, "session bus disconnected", |s| {
        !s.available && s.code == "provider-failed"
    });
    let _new_bus = ManagedChild::private_bus(&dir);
    next_matching(&rx, "reconnected empty session bus", |s| {
        !s.available && s.code == "no-session"
    });
    let _restarted = ManagedChild::player(&dir.join("first.flac"));
    next_matching(&rx, "new player after exit", |s| s.title == "first");
    shutdown.store(true, Ordering::Release);
    let stop_at = Instant::now();
    worker.join().unwrap();
    assert!(stop_at.elapsed() < Duration::from_secs(5));
    assert!(matches!(
        rx.try_recv(),
        Err(mpsc::TryRecvError::Disconnected)
    ));
}
