use serde::{Deserialize, Serialize};
use std::sync::mpsc as std_mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use sysinfo::Networks;
use tauri::menu::Menu;

/// Request types sent to the MTA media thread.
/// All WinRT async calls run on this thread; the MTA apartment lets the
/// thread pool signal async completions without a dedicated message pump.
/// The enum is defined unconditionally: it only carries plain channel
/// senders, so every platform can name the type in command signatures.
pub enum MediaRequest {
    Read(std_mpsc::Sender<MediaSessionStatus>),
    Action(String, std_mpsc::Sender<Result<MediaControlResult, String>>),
}

/// Channel sender for routing requests to the STA media thread.
/// Unconditional for the same reason as [`MediaRequest`] — it is a plain
/// channel alias used by both the Windows thread and the non-Windows stub.
pub type MediaRequestSender = Arc<Mutex<std_mpsc::Sender<MediaRequest>>>;

/// How often the media refresh timer re-publishes a playing session so the
/// frontend expiry window (30s) is never breached by silence.
pub const MEDIA_REFRESH_INTERVAL: Duration = Duration::from_secs(20);

/// Background poll cadence on the media thread. This is cheap (cached
/// SessionManager, no P/Invoke across the win32 boundary per tick) so 1s
/// is fine. Tightening this gives smoother progress updates at the cost of
/// more wakeups per second.
pub const MEDIA_POLL_INTERVAL: Duration = Duration::from_millis(1000);

/// In-app language selection shared by the frontend i18n switch and the
/// native tray menu labels. Adding a language means extending both the
/// serde remap in [`deserialize_stored_language`] and the tray label table
/// in `crate::tray`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppLanguage {
    En,
    ZhCn,
}

impl AppLanguage {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            AppLanguage::En => "en",
            AppLanguage::ZhCn => "zh-CN",
        }
    }

    /// Maps a persisted (or IPC-supplied) language string onto a known
    /// language. Missing and unknown values fall back to English — the same
    /// fallback the tray label table applies.
    #[must_use]
    pub fn from_stored(value: Option<&str>) -> Self {
        match value {
            Some("zh-CN") => AppLanguage::ZhCn,
            _ => AppLanguage::En,
        }
    }
}

/// Remaps unknown language strings to `None` during decode so a corrupt or
/// future value never invalidates the whole preferences document: the other
/// fields still decode, and label selection falls back to English.
fn deserialize_stored_language<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = Option::<String>::deserialize(deserializer)?;
    Ok(match value.as_deref() {
        Some("en" | "zh-CN") => value,
        _ => None,
    })
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopStatusPreferences {
    pub always_float: bool,
    pub avoid_fullscreen: bool,
    pub lock_position: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window_position: Option<StatusWindowPosition>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_stored_language"
    )]
    pub language: Option<String>,
}

impl Default for DesktopStatusPreferences {
    fn default() -> Self {
        Self {
            always_float: true,
            avoid_fullscreen: true,
            lock_position: false,
            window_position: None,
            language: None,
        }
    }
}

/// Last known physical window position plus the monitor work-area facts used
/// to restore it as a logical position after DPI or monitor changes.
///
/// We intentionally persist only bounded geometry and scale data. Monitor
/// names, paths, usernames, and other machine-identifying values never enter
/// the preferences file or IPC payload.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusWindowPosition {
    pub x: i32,
    pub y: i32,
    pub work_area_x: i32,
    pub work_area_y: i32,
    pub work_area_width: u32,
    pub work_area_height: u32,
    pub scale_factor_milli: u16,
}

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowPolicySupport {
    pub always_float: bool,
    pub avoid_fullscreen: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusCenterSettingsSnapshot {
    pub preferences: DesktopStatusPreferences,
    #[cfg(target_os = "linux")]
    pub window_policy: WindowPolicySupport,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusCenterSettingsPayload {
    pub preferences: DesktopStatusPreferences,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusCenterOpenSettingsPayload {
    pub source: &'static str,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusCenterMenuActionPayload {
    pub action: &'static str,
    pub checked: Option<bool>,
}

pub struct StatusCenterMenuItems<R: tauri::Runtime> {
    pub window_policy: WindowPolicySupport,
    pub menu: Menu<R>,
    pub always_float: tauri::menu::CheckMenuItem<R>,
    pub avoid_fullscreen: tauri::menu::CheckMenuItem<R>,
    pub lock_position: tauri::menu::CheckMenuItem<R>,
}

pub struct NetworkSample {
    pub received_bytes: u64,
    pub transmitted_bytes: u64,
    pub sampled_at: std::time::Instant,
}

#[derive(Default)]
pub struct SystemPerformanceCache {
    pub networks: Option<Networks>,
    pub network_sample: Option<NetworkSample>,
}

/// Transient compact geometry. Settings changes never write this to preferences.
#[derive(Clone)]
pub(crate) struct CompactStatusWindow {
    pub position: Option<StatusWindowPosition>,
    pub size: tauri::LogicalSize<f64>,
}

pub struct DesktopProductState<R: tauri::Runtime> {
    pub preferences: DesktopStatusPreferences,
    pub menu_items: Option<StatusCenterMenuItems<R>>,
    pub perf_cache: SystemPerformanceCache,
    pub(crate) compact_window: Option<CompactStatusWindow>,
}

impl<R: tauri::Runtime> Default for DesktopProductState<R> {
    fn default() -> Self {
        Self {
            preferences: DesktopStatusPreferences::default(),
            menu_items: None,
            perf_cache: SystemPerformanceCache::default(),
            compact_window: None,
        }
    }
}

pub type SharedDesktopProductState<R> = Arc<Mutex<DesktopProductState<R>>>;

// MediaRequest and MediaRequestSender are defined above (unconditional).

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeCapabilities {
    pub runtime: String,
    pub fixture_ipc: bool,
    pub tray: bool,
    pub always_on_top: bool,
    pub windows_providers: bool,
    pub configured_shell_window: ConfiguredShellWindow,
}

/// Bounded application metadata exposed to the diagnostics surface.
///
/// This deliberately contains only build/runtime facts. Hostnames, paths,
/// account names, and other machine-identifying values must not cross the
/// Tauri boundary.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppRuntimeMetadata {
    pub app_version: String,
    pub platform: &'static str,
    pub runtime: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GuestProviderCapability {
    pub kind: &'static str,
    pub quality: &'static str,
    pub code: &'static str,
    pub safe_to_display: bool,
    pub last_checked_at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GuestProviderCapabilitiesPayload {
    pub providers: Vec<GuestProviderCapability>,
}

#[derive(Clone, Copy, Default, PartialEq, Serialize)]
pub struct MediaSupportedActions {
    pub play: bool,
    pub pause: bool,
    pub previous: bool,
    pub next: bool,
}

#[derive(Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSessionStatus {
    pub available: bool,
    pub controllable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub supported_actions: Option<MediaSupportedActions>,
    pub playback_status: &'static str,
    pub progress: u8,
    pub position_ms: Option<u64>,
    pub duration_ms: Option<u64>,
    pub title: String,
    pub artist: String,
    pub code: &'static str,
    pub checked_at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfiguredShellWindow {
    pub configured: bool,
    pub title: String,
    pub width: u16,
    pub height: u16,
    pub min_width: u16,
    pub min_height: u16,
    pub resizable: bool,
    pub centered: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemPerformanceSnapshot {
    pub cpu: u8,
    pub memory: u8,
    pub download_speed: u64,
    pub upload_speed: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemPerformanceDiagnosticPayload {
    pub quality: &'static str,
    pub code: &'static str,
    pub source: &'static str,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemPerformanceStatusPayload {
    pub snapshot: SystemPerformanceSnapshot,
    pub diagnostic: SystemPerformanceDiagnosticPayload,
    pub checked_at: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardNotice {
    pub copied_at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaControlResult {
    pub success: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayPolicy {
    pub foreground_fullscreen: bool,
    pub should_float: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowPositionCorrection {
    pub corrected: bool,
    pub x: i32,
    pub y: i32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusAssistStatePayload {
    pub active: bool,
    pub profile: String,
    pub code: &'static str,
    pub controllable: bool,
    pub checked_at: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationSummaryPayload {
    pub focus_assist_active: bool,
    pub checked_at: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadControlResult {
    pub success: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadFolderStatus {
    pub status: &'static str,
    pub active_downloads: u32,
    pub progress: Option<u8>,
    pub progress_accuracy: &'static str,
    pub controllable: bool,
    pub code: &'static str,
    pub checked_at: u64,
}
