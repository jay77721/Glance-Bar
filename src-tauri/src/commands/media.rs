// ---------------------------------------------------------------------------
// Windows Media Session (GSMTC) commands.
// ---------------------------------------------------------------------------

use crate::types::MediaSessionStatus;

#[cfg(windows)]
use tauri::State;

// Only the Windows command variants take the media-thread sender in their
// signatures; the non-Windows stubs below do not, so this import would be
// unused there.
#[cfg(windows)]
use crate::types::MediaRequestSender;

#[cfg(windows)]
#[tauri::command]
pub async fn get_media_session_status(
    sender: State<'_, MediaRequestSender>,
) -> Result<MediaSessionStatus, String> {
    use std::sync::mpsc as std_mpsc;

    let sender_clone: MediaRequestSender = sender.inner().clone();
    let (reply_tx, reply_rx) = std_mpsc::channel();
    let tx = sender_clone
        .lock()
        .map_err(|_| "media sender lock poisoned".to_string())?;
    tx.send(crate::types::MediaRequest::Read(reply_tx))
        .map_err(|_| "media thread channel closed".to_string())?;
    drop(tx);
    Ok(reply_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap_or_else(|_| MediaSessionStatus {
            available: false,
            controllable: false,
            supported_actions: None,
            playback_status: "unavailable",
            progress: 0,
            position_ms: None,
            duration_ms: None,
            title: String::new(),
            artist: String::new(),
            code: "sta-timeout",
            checked_at: crate::unix_time_ms(),
        }))
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn get_media_session_status(
    monitor: tauri::State<'_, crate::media::linux::MediaMonitor>,
) -> Result<MediaSessionStatus, String> {
    Ok(monitor.current_status().await)
}

#[cfg(not(any(windows, target_os = "linux")))]
#[tauri::command]
pub async fn get_media_session_status() -> Result<MediaSessionStatus, String> {
    Ok(crate::media::macos::read_current_status())
}

#[cfg(windows)]
#[tauri::command]
pub async fn media_control(
    action: String,
    sender: State<'_, MediaRequestSender>,
) -> Result<crate::types::MediaControlResult, String> {
    use std::sync::mpsc as std_mpsc;

    let sender_clone: MediaRequestSender = sender.inner().clone();
    let (reply_tx, reply_rx) = std_mpsc::channel();
    let tx = sender_clone
        .lock()
        .map_err(|_| "media sender lock poisoned".to_string())?;
    tx.send(crate::types::MediaRequest::Action(action, reply_tx))
        .map_err(|_| "media thread channel closed".to_string())?;
    drop(tx);
    let result: crate::types::MediaControlResult = reply_rx
        .recv_timeout(std::time::Duration::from_secs(5))
        .map_err(|_| "media thread timed out".to_string())?
        .map_err(|e| format!("media action failed: {e}"))?;

    Ok(result)
}

#[cfg(not(windows))]
#[tauri::command]
pub async fn media_control(action: String) -> Result<crate::types::MediaControlResult, String> {
    let _ = action;
    Err("media control is only supported on Windows".into())
}

// ---------------------------------------------------------------------------
// Media-control action execution — invoked by the MTA media thread.
// ---------------------------------------------------------------------------
#[cfg(any(windows, test))]
#[derive(Debug, PartialEq)]
enum TransportOperation {
    Play,
    Pause,
    Previous,
    Next,
}

#[cfg(any(windows, test))]
fn permitted_operation(
    action: &str,
    playing: bool,
    controls: crate::types::MediaSupportedActions,
) -> Result<Option<TransportOperation>, String> {
    let (allowed, operation) = match action {
        "play-pause" if playing => (controls.pause, TransportOperation::Pause),
        "play-pause" => (controls.play, TransportOperation::Play),
        "previous" => (controls.previous, TransportOperation::Previous),
        "next" => (controls.next, TransportOperation::Next),
        _ => return Err(format!("unknown media action: {action}")),
    };
    Ok(allowed.then_some(operation))
}

#[cfg(windows)]
pub fn execute_media_action(action: &str) -> Result<crate::types::MediaControlResult, String> {
    let timeout = std::time::Duration::from_secs(5);

    let async_op =
        windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| format!("media manager request failed: {e}"))?;
    let manager = crate::media::windows::mta_wait_async(async_op, timeout)
        .map_err(|e| format!("media manager get failed: {e}"))?;

    let session = manager
        .GetCurrentSession()
        .map_err(|e| format!("no active media session: {e}"))?;

    use windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlaybackStatus;
    let info = session
        .GetPlaybackInfo()
        .map_err(|e| format!("playback info failed: {e}"))?;
    let controls = crate::media::windows::supported_actions(&info);
    let playing = info
        .PlaybackStatus()
        .map_err(|e| format!("playback status failed: {e}"))?
        == PlaybackStatus::Playing;
    let Some(operation) = permitted_operation(action, playing, controls)? else {
        return Ok(crate::types::MediaControlResult { success: false });
    };
    let op = match operation {
        TransportOperation::Play => session.TryPlayAsync(),
        TransportOperation::Pause => session.TryPauseAsync(),
        TransportOperation::Previous => session.TrySkipPreviousAsync(),
        TransportOperation::Next => session.TrySkipNextAsync(),
    }
    .map_err(|e| format!("{action} dispatch failed: {e}"))?;
    let success = crate::media::windows::mta_wait_async(op, timeout)
        .map_err(|e| format!("{action} failed: {e}"))?;
    Ok(crate::types::MediaControlResult { success })
}

#[cfg(test)]
mod tests {
    use super::{permitted_operation, TransportOperation};
    use crate::types::MediaSupportedActions;

    #[test]
    fn dispatches_only_operations_enabled_in_the_current_playback_state() {
        let playing = MediaSupportedActions {
            pause: true,
            ..Default::default()
        };
        assert_eq!(
            permitted_operation("play-pause", true, playing),
            Ok(Some(TransportOperation::Pause))
        );
        for action in ["next", "previous"] {
            assert_eq!(permitted_operation(action, true, playing), Ok(None));
        }
        assert_eq!(permitted_operation("play-pause", false, playing), Ok(None));

        let paused = MediaSupportedActions {
            play: true,
            previous: true,
            next: true,
            ..Default::default()
        };
        assert_eq!(
            permitted_operation("play-pause", false, paused),
            Ok(Some(TransportOperation::Play))
        );
        assert_eq!(permitted_operation("play-pause", true, paused), Ok(None));
        assert_eq!(
            permitted_operation("previous", false, paused),
            Ok(Some(TransportOperation::Previous))
        );
        assert_eq!(
            permitted_operation("next", false, paused),
            Ok(Some(TransportOperation::Next))
        );
        assert!(permitted_operation("stop", false, paused).is_err());
    }
    #[cfg(windows)]
    #[test]
    #[ignore = "requires the controlled Chrome media fixture on a disposable Windows desktop"]
    fn refuses_unsupported_skips_in_the_live_chrome_fixture() {
        use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;
        use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};
        // This test owns its MTA apartment; the production command uses its media worker thread.
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.unwrap();
        let timeout = std::time::Duration::from_secs(5);
        let manager = crate::media::windows::mta_wait_async(
            GlobalSystemMediaTransportControlsSessionManager::RequestAsync().unwrap(),
            timeout,
        )
        .unwrap();
        let session = manager.GetCurrentSession().unwrap();
        let metadata = crate::media::windows::mta_wait_async(
            session.TryGetMediaPropertiesAsync().unwrap(),
            timeout,
        )
        .unwrap();
        assert_eq!(metadata.Title().unwrap().to_string(), "Glance test track A");
        assert_eq!(metadata.Artist().unwrap().to_string(), "Test artist A");
        let caps = crate::media::windows::supported_actions(&session.GetPlaybackInfo().unwrap());
        assert!(caps.pause);
        assert!(!caps.previous && !caps.next);
        for action in ["previous", "next"] {
            assert!(!super::execute_media_action(action).unwrap().success);
        }
        drop((metadata, session, manager));
        unsafe { RoUninitialize() };
    }
}
