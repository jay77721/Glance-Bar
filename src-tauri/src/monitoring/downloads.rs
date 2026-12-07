use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use crate::types::DownloadFolderStatus;

#[cfg(any(
    windows,
    all(target_os = "macos", feature = "macos-downloads-validation"),
    all(target_os = "linux", feature = "linux-downloads-validation"),
    test
))]
mod folder {
    use std::ffi::OsStr;
    use std::io;
    use std::path::Path;

    const MAX_ACTIVE: u32 = 1_000;
    #[cfg(any(windows, test))]
    const WINDOWS_EXTENSIONS: &[&str] = &["part", "crdownload", "tmp", "download", "opdownload"];
    #[cfg(any(
        all(target_os = "linux", feature = "linux-downloads-validation"),
        all(target_os = "macos", feature = "macos-downloads-validation"),
        test
    ))]
    const CHROME_FIREFOX_EXTENSIONS: &[&str] = &["crdownload", "part"];

    fn error_code(error: io::Error) -> &'static str {
        match error.kind() {
            io::ErrorKind::PermissionDenied => "permission-denied",
            _ => "error",
        }
    }

    pub(super) fn count(
        dir: &Path,
        extensions: &[&str],
        entry_budget: usize,
    ) -> Result<u32, &'static str> {
        let mut active = 0;
        for (inspected, entry) in std::fs::read_dir(dir).map_err(error_code)?.enumerate() {
            // A partial scan cannot establish an idle or terminal state.
            if inspected >= entry_budget {
                return Err("error");
            }
            let entry = entry.map_err(error_code)?;
            let name = entry.file_name();
            let Some(ext) = Path::new(&name).extension().and_then(OsStr::to_str) else {
                continue;
            };
            if !extensions
                .iter()
                .any(|known| known.eq_ignore_ascii_case(ext))
            {
                continue;
            }
            match entry.file_type() {
                Ok(kind) if kind.is_file() => {
                    active += 1;
                    if active == MAX_ACTIVE {
                        break;
                    }
                }
                Ok(_) => {}
                Err(err) if err.kind() == io::ErrorKind::NotFound => {}
                Err(err) => return Err(error_code(err)),
            }
        }
        Ok(active)
    }

    #[cfg(windows)]
    pub(crate) fn read() -> Result<u32, &'static str> {
        // FOLDERID_Downloads follows moves made through the Windows shell.
        let dir = dirs::download_dir().ok_or("error")?;
        count(&dir, WINDOWS_EXTENSIONS, usize::MAX)
    }

    #[cfg(all(target_os = "linux", feature = "linux-downloads-validation"))]
    pub(crate) fn read() -> Result<u32, &'static str> {
        // dirs reads XDG_CONFIG_HOME/user-dirs.dirs, including localized and
        // absolute destinations. An absent or disabled entry is not Downloads.
        let dir = dirs::download_dir().ok_or("unsupported")?;
        let actual = dir.canonicalize().map_err(error_code)?;
        if actual.parent().is_none()
            || dirs::home_dir()
                .and_then(|home| home.canonicalize().ok())
                .as_ref()
                == Some(&actual)
        {
            return Err("unsupported");
        }
        count(&actual, CHROME_FIREFOX_EXTENSIONS, 10_000)
    }

    #[cfg(all(target_os = "macos", feature = "macos-downloads-validation"))]
    pub(crate) fn read() -> Result<u32, &'static str> {
        use objc2::rc::autoreleasepool;
        use objc2_foundation::{
            NSHomeDirectory, NSSearchPathDirectory, NSSearchPathDomainMask,
            NSSearchPathForDirectoriesInDomains,
        };
        use std::path::PathBuf;

        let (dir, home) = autoreleasepool(|_| {
            let directories = NSSearchPathForDirectoriesInDomains(
                NSSearchPathDirectory::DownloadsDirectory,
                NSSearchPathDomainMask::UserDomainMask,
                true,
            );
            (
                directories
                    .firstObject()
                    .map(|p| PathBuf::from(p.to_string())),
                PathBuf::from(NSHomeDirectory().to_string()),
            )
        });
        let dir = dir.filter(|p| p.is_absolute()).ok_or("unsupported")?;
        let actual = dir.canonicalize().map_err(error_code)?;
        if actual.parent().is_none() || home.canonicalize().ok().as_ref() == Some(&actual) {
            return Err("unsupported");
        }
        count(&actual, CHROME_FIREFOX_EXTENSIONS, 10_000)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[cfg(target_os = "macos")]
        #[test]
        fn denied_test_directory_is_unavailable_and_recovers() {
            use std::os::unix::fs::PermissionsExt;
            let dir = std::env::temp_dir()
                .join(format!("glance-mac-download-mode-{}", std::process::id()));
            std::fs::create_dir(&dir).unwrap();
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0)).unwrap();
            let denied = count(&dir, CHROME_FIREFOX_EXTENSIONS, 10_000);
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();
            let recovered = count(&dir, CHROME_FIREFOX_EXTENSIONS, 10_000);
            std::fs::remove_dir(&dir).unwrap();
            assert_eq!(denied, Err("permission-denied"));
            assert_eq!(recovered, Ok(0));
            // POSIX access denied and operation not permitted share the same
            // bounded public error. Neither establishes the user's TCC decision.
            assert_eq!(
                error_code(io::Error::from_raw_os_error(1)),
                "permission-denied"
            );
        }

        #[test]
        fn counts_only_regular_browser_markers_and_caps_at_the_ipc_limit() {
            let dir = std::env::temp_dir()
                .join(format!("glance-bounded-downloads-{}", std::process::id()));
            std::fs::create_dir(&dir).unwrap();
            std::fs::write(dir.join("active.CRDOWNLOAD"), []).unwrap();
            std::fs::write(dir.join("browser.part"), []).unwrap();
            std::fs::write(dir.join("finished.bin"), []).unwrap();
            std::fs::write(dir.join("unrelated.tmp"), []).unwrap();
            std::fs::create_dir(dir.join("directory.crdownload")).unwrap();
            #[cfg(unix)]
            std::os::unix::fs::symlink(dir.join("finished.bin"), dir.join("link.crdownload"))
                .unwrap();
            assert_eq!(count(&dir, CHROME_FIREFOX_EXTENSIONS, 10_000), Ok(2));
            assert_eq!(count(&dir, CHROME_FIREFOX_EXTENSIONS, 1), Err("error"));
            assert_eq!(count(&dir, WINDOWS_EXTENSIONS, usize::MAX), Ok(3));
            for i in 0..1001 {
                std::fs::write(dir.join(format!("{i}.crdownload")), []).unwrap();
            }
            assert_eq!(count(&dir, CHROME_FIREFOX_EXTENSIONS, 10_000), Ok(1_000));
            std::fs::remove_dir_all(&dir).unwrap();
            assert_eq!(count(&dir, CHROME_FIREFOX_EXTENSIONS, 10_000), Err("error"));
            assert_eq!(
                error_code(io::ErrorKind::PermissionDenied.into()),
                "permission-denied"
            );
        }
    }
}

#[cfg(not(any(
    windows,
    all(target_os = "macos", feature = "macos-downloads-validation"),
    all(target_os = "linux", feature = "linux-downloads-validation")
)))]
fn read() -> Result<u32, &'static str> {
    Err("unsupported")
}

#[cfg(any(
    windows,
    all(target_os = "macos", feature = "macos-downloads-validation"),
    all(target_os = "linux", feature = "linux-downloads-validation")
))]
use folder::read;

fn observation(previous: u32, result: Result<u32, &'static str>) -> DownloadFolderStatus {
    let (status, active_downloads, code) = match result {
        Ok(0) if previous > 0 => ("ended_unknown", 0, "available"),
        Ok(0) => ("idle", 0, "available"),
        Ok(count) => ("active", count, "available"),
        Err("unsupported") if previous == 0 => ("idle", 0, "unsupported"),
        Err(code) => ("error", 0, code),
    };
    DownloadFolderStatus {
        status,
        active_downloads,
        progress: None,
        progress_accuracy: "none",
        controllable: false,
        code,
        checked_at: crate::unix_time_ms(),
    }
}

pub fn download_snapshot() -> DownloadFolderStatus {
    observation(0, read())
}

#[cfg(any(
    windows,
    all(target_os = "macos", feature = "macos-downloads-validation"),
    all(target_os = "linux", feature = "linux-downloads-validation")
))]
pub fn start_download_monitor(app: tauri::AppHandle, shutdown: Arc<AtomicBool>) {
    use std::sync::atomic::Ordering;
    use tauri::Emitter;

    std::thread::spawn(move || {
        let mut previous = ("idle", 0, "available");
        while !shutdown.load(Ordering::Relaxed) {
            let event = observation(previous.1, read());
            let next = (event.status, event.active_downloads, event.code);
            if next != previous {
                let _ = app.emit("status-center://download-changed", &event);
                previous = next;
            }
            std::thread::sleep(std::time::Duration::from_secs(1));
        }
    });
}

#[cfg(not(any(
    windows,
    all(target_os = "macos", feature = "macos-downloads-validation"),
    all(target_os = "linux", feature = "linux-downloads-validation")
)))]
pub fn start_download_monitor(_app: tauri::AppHandle, _shutdown: Arc<AtomicBool>) {}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn disappearance_is_unknown_and_recovery_is_a_fresh_observation() {
        assert_eq!(observation(2, Ok(1)).status, "active");
        assert_eq!(observation(1, Ok(0)).status, "ended_unknown");
        assert_eq!(observation(0, Ok(0)).status, "idle");
        assert_eq!(observation(2, Err("permission-denied")).status, "error");
        assert_eq!(observation(2, Err("unsupported")).status, "error");
        assert_eq!(observation(0, Ok(2)).active_downloads, 2);
        let fields = serde_json::to_value(observation(0, Ok(2))).unwrap();
        let keys: Vec<_> = fields
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(
            keys,
            [
                "activeDownloads",
                "checkedAt",
                "code",
                "controllable",
                "progress",
                "progressAccuracy",
                "status"
            ]
        );
    }

    // The harness drives the native reader in a private Linux XDG configuration
    // or a disposable Mac account. Only the public observation is returned.
    #[cfg(any(
        all(target_os = "linux", feature = "linux-downloads-validation"),
        all(target_os = "macos", feature = "macos-downloads-validation")
    ))]
    #[test]
    #[ignore = "run node scripts/test-browser-downloads.mjs with Chromium or Firefox"]
    fn browser_observations() {
        use std::io::BufRead;
        let config =
            std::env::var_os("GLANCE_DOWNLOAD_TEST_CONFIG").expect("use the Chromium harness");
        assert_eq!(Some(config), std::env::var_os("XDG_CONFIG_HOME"));
        #[cfg(target_os = "macos")]
        assert_eq!(
            std::env::var("GLANCE_DISPOSABLE_MAC_ACCOUNT").as_deref(),
            Ok("1")
        );
        let mut previous = 0;
        println!("DOWNLOAD_TEST_READY");
        for line in std::io::stdin().lock().lines() {
            let result = match line.unwrap().as_str() {
                "snapshot" => download_snapshot(),
                "next" => {
                    let event = observation(previous, read());
                    previous = event.active_downloads;
                    event
                }
                "quit" => break,
                _ => panic!("unexpected harness request"),
            };
            println!(
                "DOWNLOAD_OBSERVATION {}",
                serde_json::to_string(&result).unwrap()
            );
        }
    }

    #[cfg(all(target_os = "macos", not(feature = "macos-downloads-validation")))]
    #[test]
    fn standard_macos_build_returns_unsupported() {
        assert_eq!(download_snapshot().code, "unsupported");
    }

    #[cfg(all(target_os = "linux", not(feature = "linux-downloads-validation")))]
    #[test]
    fn standard_linux_build_returns_unsupported() {
        assert_eq!(download_snapshot().code, "unsupported");
    }
}

#[cfg(all(test, windows))]
#[path = "windows_redirected_downloads_test.rs"]
mod redirected;
