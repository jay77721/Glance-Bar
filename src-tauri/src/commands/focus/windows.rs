use std::io;

use winreg::enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE};
use winreg::RegKey;

use crate::types::FocusAssistStatePayload;

const QUIET_HOURS: &str = r"Software\Microsoft\Windows\CurrentVersion\QuietHours";
const ENABLED: &str = "NFPEnabled";

fn read_enabled(key: &RegKey) -> io::Result<bool> {
    match key.get_value::<u32, _>(ENABLED)? {
        0 => Ok(false),
        1 => Ok(true),
        _ => Err(io::ErrorKind::InvalidData.into()),
    }
}

fn observe(path: &str) -> io::Result<FocusAssistStatePayload> {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let (key, controllable) =
        match root.open_subkey_with_flags(path, KEY_QUERY_VALUE | KEY_SET_VALUE) {
            Ok(key) => (key, true),
            Err(err) if err.kind() == io::ErrorKind::PermissionDenied => {
                (root.open_subkey_with_flags(path, KEY_QUERY_VALUE)?, false)
            }
            Err(err) => return Err(err),
        };

    Ok(FocusAssistStatePayload {
        active: read_enabled(&key)?,
        profile: key.get_value("Profile").unwrap_or_default(),
        code: "available",
        controllable,
        checked_at: crate::unix_time_ms(),
    })
}

pub(crate) fn read_focus_assist_state() -> FocusAssistStatePayload {
    observe(QUIET_HOURS).unwrap_or_else(|err| FocusAssistStatePayload {
        active: false,
        profile: String::new(),
        code: if err.kind() == io::ErrorKind::PermissionDenied {
            "permission-denied"
        } else {
            "error"
        },
        controllable: false,
        checked_at: crate::unix_time_ms(),
    })
}

fn stop_at(path: &str) -> io::Result<()> {
    let key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(path, KEY_QUERY_VALUE | KEY_SET_VALUE)?;
    if read_enabled(&key)? {
        key.set_value(ENABLED, &0u32)?;
    }
    Ok(())
}

pub(super) fn stop_native_focus_session() -> Result<(), String> {
    stop_at(QUIET_HOURS).map_err(|err| match err.kind() {
        io::ErrorKind::PermissionDenied => "Focus Assist is read-only".to_owned(),
        _ => "Focus Assist setting is unavailable".to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "scripts/test-windows-focus-access.ps1 sets up isolated writable and read-only keys"]
    fn observes_access_and_stops_only_an_existing_writable_setting() {
        let id = std::env::var("GLANCE_FOCUS_TEST_ID").unwrap();
        assert_eq!(id.len(), 32);
        assert!(id.bytes().all(|ch| ch.is_ascii_hexdigit()));
        let base = format!(r"Software\GlanceBarFocusTest-{id}");
        let path = |name: &str| format!(r"{base}\{name}");

        let writable = path("Writable");
        let state = observe(&writable).unwrap();
        assert!(state.active && state.controllable);
        assert_eq!(state.code, "available");
        stop_at(&writable).unwrap();
        assert!(!observe(&writable).unwrap().active);
        stop_at(&writable).unwrap();

        let read_only = path("ReadOnly");
        let state = observe(&read_only).unwrap();
        assert!(state.active && !state.controllable);
        assert_eq!(state.code, "available");
        assert_eq!(
            stop_at(&read_only).unwrap_err().kind(),
            io::ErrorKind::PermissionDenied
        );
        assert!(observe(&read_only).unwrap().active);

        for name in ["MissingKey", "MissingValue", "MalformedValue"] {
            assert!(observe(&path(name)).is_err());
            assert!(stop_at(&path(name)).is_err());
        }
    }
}
