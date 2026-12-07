// ---------------------------------------------------------------------------
// Platform window-policy module.
// ---------------------------------------------------------------------------
// Each platform owns one file behind the PlatformWindowPolicy trait:
// Windows uses Win32, macOS applies the floating level, and Linux gates its X11 policy.
// commands/window.rs selects the active policy via #[cfg] and delegates the
// unsafe / platform-specific work here, so the command layer stays thin.

pub mod linux;
#[cfg(target_os = "macos")]
pub mod macos;
#[cfg(windows)]
pub mod windows;

use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::WebviewWindow;

/// Operations that differ per-platform: DWM shadow suppression, z-order
/// control, tool-window styling, and fullscreen detection.
///
/// Implemented by `WindowsPolicy`, `MacPolicy`, and `LinuxPolicy`. The active
/// implementation is selected at `#[cfg]` time by `commands/window.rs`.
pub trait PlatformWindowPolicy {
    /// Strip DWM shadow / rounded-corner artifacts and reapply after the
    /// WebView2/DWM late-init resets (windows only; no-op elsewhere).
    fn disable_shadow(window: &WebviewWindow, shutdown: Arc<AtomicBool>);

    /// Set the platform tool-window style when supported.
    fn apply_tool_style(window: &WebviewWindow) -> Result<(), String>;

    /// Apply the floating preference using the platform's window stacking policy.
    fn set_z_order(window: &WebviewWindow, floating: bool) -> Result<(), String>;

    /// Check the foreground window on the overlay's native display backend.
    fn foreground_is_fullscreen(window: &WebviewWindow) -> bool;
}
