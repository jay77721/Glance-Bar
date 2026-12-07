use super::{observation, read};
use crate::commands::system::get_download_state;
use crate::types::DownloadFolderStatus;
use std::{env, fs, path::PathBuf};

fn expect(state: &DownloadFolderStatus, count: u32, status: &str) {
    assert_eq!(state.code, "available");
    assert_eq!(state.status, status);
    assert_eq!(state.active_downloads, count);
    assert!(state.progress.is_none());
    assert_eq!(state.progress_accuracy, "none");
    assert!(!state.controllable);
}

#[test]
#[ignore = "scripts/test-windows-redirected-downloads.ps1 prepares a disposable Shell session"]
fn snapshot_and_poll_follow_the_redirected_folder() {
    let dir = PathBuf::from(
        env::var_os("GLANCE_REDIRECTED_DOWNLOAD_FIXTURE").expect("use the Windows CI fixture"),
    );
    // The fixture provisioned one .part file before the first product read.
    // Only mutate our private directory, never the user's original Downloads.
    assert_eq!(
        env::var("RUNNER_ENVIRONMENT").as_deref(),
        Ok("github-hosted")
    );
    assert_eq!(
        dir.parent(),
        env::var_os("RUNNER_TEMP").map(PathBuf::from).as_deref()
    );
    assert!(dir
        .file_name()
        .unwrap()
        .to_string_lossy()
        .starts_with("glance-download-check-"));

    let first = get_download_state();
    expect(&first, 1, "active");
    let transfer = dir.join("second.crdownload");
    fs::write(&transfer, b"second").unwrap();
    let second = observation(first.active_downloads, read());
    expect(&second, 2, "active");

    fs::rename(dir.join("first.part"), dir.join("first.txt")).unwrap();
    fs::rename(transfer, dir.join("second.txt")).unwrap();
    expect(
        &observation(second.active_downloads, read()),
        0,
        "ended_unknown",
    );
    expect(&get_download_state(), 0, "idle");
}
