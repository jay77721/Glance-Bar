// ---------------------------------------------------------------------------
// Focus Assist, notification summary commands + their registry helpers.
// ---------------------------------------------------------------------------

use crate::types::{FocusAssistStatePayload, NotificationSummaryPayload};

// The gated Linux focus implementation (GNOME GSettings / KDE D-Bus
// observation for validation builds) lives in its own submodule,
// mirroring the media provider layout — see commands/focus/linux.rs.
#[cfg(target_os = "linux")]
mod linux;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub(crate) use windows::read_focus_assist_state;
#[cfg(windows)]
use windows::stop_native_focus_session;

#[cfg(target_os = "linux")]
pub(crate) fn read_focus_assist_state() -> FocusAssistStatePayload {
    linux::read_focus_assist_state()
}

/// Other non-Windows targets (macOS today): no focus mechanism is
/// implemented — the same bounded unsupported stub earlier builds reported.
#[cfg(not(any(windows, target_os = "linux")))]
pub(crate) fn read_focus_assist_state() -> FocusAssistStatePayload {
    FocusAssistStatePayload {
        active: false,
        profile: String::new(),
        code: "unsupported",
        controllable: false,
        checked_at: crate::unix_time_ms(),
    }
}

#[cfg(not(windows))]
fn stop_native_focus_session() -> Result<(), String> {
    Err("focus assist control is only supported on Windows".into())
}

#[cfg(windows)]
fn read_notification_summary() -> NotificationSummaryPayload {
    let focus = read_focus_assist_state();

    NotificationSummaryPayload {
        focus_assist_active: focus.active,
        checked_at: crate::unix_time_ms(),
    }
}

#[cfg(not(windows))]
fn read_notification_summary() -> NotificationSummaryPayload {
    // Mirrors the Windows branch above: derive the summary from the focus
    // read. While the Linux gate is off (and on macOS) the focus read
    // always reports `active: false`, so this stays byte-identical to the
    // old hardcoded false.
    let focus = read_focus_assist_state();

    NotificationSummaryPayload {
        focus_assist_active: focus.active,
        checked_at: crate::unix_time_ms(),
    }
}

#[tauri::command]
pub fn get_focus_assist_state() -> FocusAssistStatePayload {
    read_focus_assist_state()
}

#[tauri::command]
pub fn stop_focus_session() -> Result<crate::types::MediaControlResult, String> {
    stop_native_focus_session()?;
    Ok(crate::types::MediaControlResult { success: true })
}

#[tauri::command]
pub fn get_notification_summary() -> NotificationSummaryPayload {
    read_notification_summary()
}
