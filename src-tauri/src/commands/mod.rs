// ---------------------------------------------------------------------------
// Commands module — all #[tauri::command] handlers extracted from lib.rs.
// ---------------------------------------------------------------------------
// Each sub-module owns one concern. lib.rs wires these into the
// invoke_handler! macro and keeps only run() + glue + constants.

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod autostart;
pub mod clipboard;
pub mod diagnostics;
pub mod focus;
pub mod media;
pub mod system;
pub mod window;
