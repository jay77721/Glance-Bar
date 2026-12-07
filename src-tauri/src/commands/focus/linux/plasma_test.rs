use super::read_state_at;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::thread;
use std::time::{Duration, Instant};

struct Process(Child);

impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn expect_focus(code: &str, active: bool, timeout: Duration) {
    let deadline = Instant::now() + timeout;
    loop {
        let state = read_state_at(1234);
        assert!(!state.controllable);
        assert!(state.profile.is_empty());
        assert_eq!(state.checked_at, 1234);
        if state.code == code && state.active == active {
            println!("Plasma focus: {code}, active={active}, read-only");
            return;
        }
        assert!(
            Instant::now() < deadline,
            "expected {code}/{active}, observed {}/{}",
            state.code,
            state.active
        );
        thread::sleep(Duration::from_millis(100));
    }
}

fn start_shell() -> Process {
    let shell = Process(
        Command::new("plasmashell")
            .arg("--no-respawn")
            .spawn()
            .expect("start Plasma Shell"),
    );
    expect_focus("available", false, Duration::from_secs(35));
    let owner = Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--dest",
            "org.freedesktop.DBus",
            "--object-path",
            "/org/freedesktop/DBus",
            "--method",
            "org.freedesktop.DBus.GetConnectionUnixProcessID",
            "org.freedesktop.Notifications",
        ])
        .output()
        .expect("look up the notification server PID");
    assert!(owner.status.success());
    assert_eq!(
        String::from_utf8_lossy(&owner.stdout).trim(),
        format!("(uint32 {},)", shell.0.id())
    );
    shell
}

#[test]
#[ignore = "requires scripts/test-linux-plasma-focus.sh and a genuine Plasma notification service"]
fn reads_plasma_and_recovers_after_its_owner_exits() {
    let activation =
        PathBuf::from(std::env::var_os("GLANCE_PLASMA_TEST_DIR").expect("private session"))
            .join("activated");
    expect_focus("unsupported", false, Duration::ZERO);
    assert!(
        !activation.exists(),
        "reader activated the absent notification service"
    );
    let shell = start_shell();
    let mut inhibition = Process(
        Command::new("kde-inhibit")
            .args(["--notifications", "sleep", "6"])
            .spawn()
            .expect("start Plasma notification inhibition"),
    );
    expect_focus("available", true, Duration::from_secs(5));
    assert!(inhibition.0.wait().expect("wait for inhibitor").success());
    expect_focus("available", false, Duration::from_secs(5));
    drop(shell);
    expect_focus("unsupported", false, Duration::from_secs(3));
    assert!(
        !activation.exists(),
        "reader restarted the notification service"
    );
    let _restarted_shell = start_shell();
}
