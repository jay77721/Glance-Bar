// AppKit window policy for the macOS status bar.

use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::WebviewWindow;

use crate::window::PlatformWindowPolicy;

pub struct MacPolicy;

impl PlatformWindowPolicy for MacPolicy {
    fn disable_shadow(_window: &WebviewWindow, _shutdown: Arc<AtomicBool>) {}

    fn apply_tool_style(_window: &WebviewWindow) -> Result<(), String> {
        Ok(())
    }

    fn set_z_order(window: &WebviewWindow, floating: bool) -> Result<(), String> {
        window
            .set_always_on_top(floating)
            .map_err(|error| error.to_string())
    }

    fn foreground_is_fullscreen(_window: &WebviewWindow) -> bool {
        // Glance Bar has no validated observer for another app's fullscreen Space.
        false
    }
}
