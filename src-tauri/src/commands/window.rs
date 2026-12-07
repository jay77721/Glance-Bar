// ---------------------------------------------------------------------------
// Window-management commands + position-correction helpers.
// ---------------------------------------------------------------------------
// The #[tauri::command] handlers live here. Platform-specific unsafe work
// (DWM shadow suppression, z-order, tool-window styling, fullscreen detection)
// is delegated to the active PlatformWindowPolicy selected below.

use crate::types::{
    CompactStatusWindow, SharedDesktopProductState, StatusCenterSettingsPayload,
    StatusWindowPosition, WindowPositionCorrection,
};
use tauri::{Manager, PhysicalPosition, State, WebviewWindow};

#[cfg(target_os = "linux")]
use crate::window::linux::LinuxPolicy as ActivePolicy;
#[cfg(target_os = "macos")]
use crate::window::macos::MacPolicy as ActivePolicy;
#[cfg(windows)]
use crate::window::windows::WindowsPolicy as ActivePolicy;

// Bring PlatformWindowPolicy into scope so trait methods are callable on the
// selected ActivePolicy via path-style dispatch (ActivePolicy::method).
use crate::window::PlatformWindowPolicy;

pub(crate) const STATUS_WINDOW_EDGE_MARGIN: i32 = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct WorkAreaGeometry {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    scale_factor_milli: u16,
}

// ---------------------------------------------------------------------------
// Commands.
// ---------------------------------------------------------------------------
#[tauri::command]
pub fn set_status_window_floating(window: WebviewWindow, floating: bool) -> Result<(), String> {
    ActivePolicy::apply_tool_style(&window)?;
    ActivePolicy::set_z_order(&window, floating)
}

pub(crate) fn apply_overlay_preferences(
    app: &tauri::AppHandle,
    preferences: &crate::types::DesktopStatusPreferences,
) -> Result<(), String> {
    let window = app
        .get_webview_window(crate::STATUS_WINDOW_LABEL)
        .ok_or("status center window not found")?;
    let foreground_fullscreen =
        preferences.avoid_fullscreen && ActivePolicy::foreground_is_fullscreen(&window);
    let floating = crate::commands::system::compute_overlay_policy(
        preferences.always_float,
        preferences.avoid_fullscreen,
        foreground_fullscreen,
    );
    set_status_window_floating(window, floating)
}

#[tauri::command]
pub fn correct_status_window_position(
    window: WebviewWindow,
) -> Result<WindowPositionCorrection, String> {
    correct_status_window_position_for_window(&window)
}

fn status_window_size<R: tauri::Runtime>(
    window: &WebviewWindow<R>,
) -> tauri::Result<tauri::PhysicalSize<u32>> {
    // The status window is borderless. At GTK startup Tao 0.35 initializes
    // its outer-size cache from the GDK window origin until a configure event.
    #[cfg(target_os = "linux")]
    {
        window.inner_size()
    }
    #[cfg(not(target_os = "linux"))]
    {
        window.outer_size()
    }
}

/// Called from lib.rs (global-shortcut reveal path) and the command above.
pub(crate) fn correct_status_window_position_for_window<R: tauri::Runtime>(
    window: &WebviewWindow<R>,
) -> Result<WindowPositionCorrection, String> {
    let position = window.outer_position().map_err(|error| error.to_string())?;
    let size = status_window_size(window).map_err(|error| error.to_string())?;
    let monitors = window
        .available_monitors()
        .map_err(|error| error.to_string())?;
    let width = size.width.min(i32::MAX as u32) as i32;
    let height = size.height.min(i32::MAX as u32) as i32;
    let (x, y) = corrected_window_position(position.x, position.y, width, height, &monitors);
    let corrected = x != position.x || y != position.y;

    if corrected {
        window
            .set_position(PhysicalPosition::new(x, y))
            .map_err(|error| error.to_string())?;
    }

    Ok(WindowPositionCorrection { corrected, x, y })
}

/// Compute the final position before submitting a native move. AppKit applies
/// moves asynchronously, so an immediate outer_position() read may still refer
/// to the previous screen. The returned geometry is the target we requested.
pub(crate) fn restore_status_window_position_for_window<R: tauri::Runtime>(
    window: &WebviewWindow<R>,
    saved: Option<&StatusWindowPosition>,
) -> Result<Option<StatusWindowPosition>, String> {
    let monitors = window
        .available_monitors()
        .map_err(|error| error.to_string())?;
    let target = match saved {
        Some(saved) => find_restore_work_area(saved, &monitors),
        None => monitors.first().map(work_area_geometry),
    };
    let Some(target) = target else {
        return Ok(None);
    };
    let size = status_window_size(window).map_err(|error| error.to_string())?;
    let width = size.width.min(i32::MAX as u32) as i32;
    let height = size.height.min(i32::MAX as u32) as i32;
    let position = restored_position(saved, width, height, target);
    window
        .set_position(PhysicalPosition::new(position.x, position.y))
        .map_err(|error| error.to_string())?;
    Ok(Some(position))
}

fn restored_position(
    saved: Option<&StatusWindowPosition>,
    width: i32,
    height: i32,
    target: WorkAreaGeometry,
) -> StatusWindowPosition {
    let (x, y) = saved.map_or_else(
        || default_window_position(width, height, target),
        |saved| logical_window_position(saved, target),
    );
    let (x, y) = fit_position_to_work_area(x, y, width, height, target);
    position_in_work_area(x, y, target)
}

fn capture_status_window_position<R: tauri::Runtime>(
    window: &WebviewWindow<R>,
) -> Result<StatusWindowPosition, String> {
    let position = window.outer_position().map_err(|error| error.to_string())?;
    let monitors = window
        .available_monitors()
        .map_err(|error| error.to_string())?;
    let geometry = monitors
        .iter()
        .find(|monitor| {
            let geometry = work_area_geometry(monitor);
            point_inside_work_area(position.x, position.y, geometry)
        })
        .or_else(|| monitors.first())
        .map(work_area_geometry)
        .ok_or_else(|| "no monitor available for window position".to_string())?;

    Ok(position_in_work_area(position.x, position.y, geometry))
}

fn position_in_work_area(x: i32, y: i32, geometry: WorkAreaGeometry) -> StatusWindowPosition {
    StatusWindowPosition {
        x,
        y,
        work_area_x: geometry.x,
        work_area_y: geometry.y,
        work_area_width: geometry.width.max(1) as u32,
        work_area_height: geometry.height.max(1) as u32,
        scale_factor_milli: geometry.scale_factor_milli,
    }
}

fn work_area_geometry(monitor: &tauri::window::Monitor) -> WorkAreaGeometry {
    let work_area = monitor.work_area();
    WorkAreaGeometry {
        x: work_area.position.x,
        y: work_area.position.y,
        width: work_area.size.width.min(i32::MAX as u32) as i32,
        height: work_area.size.height.min(i32::MAX as u32) as i32,
        scale_factor_milli: scale_factor_milli(monitor.scale_factor()),
    }
}

fn scale_factor_milli(value: f64) -> u16 {
    if !value.is_finite() || value <= 0.0 {
        return 1_000;
    }

    (value * 1_000.0).round().clamp(1.0, 65_535.0) as u16
}

fn point_inside_work_area(x: i32, y: i32, area: WorkAreaGeometry) -> bool {
    let right = i64::from(area.x) + i64::from(area.width);
    let bottom = i64::from(area.y) + i64::from(area.height);
    i64::from(x) >= i64::from(area.x)
        && i64::from(x) < right
        && i64::from(y) >= i64::from(area.y)
        && i64::from(y) < bottom
}

fn find_restore_work_area(
    saved: &StatusWindowPosition,
    monitors: &[tauri::window::Monitor],
) -> Option<WorkAreaGeometry> {
    let areas = monitors.iter().map(work_area_geometry).collect::<Vec<_>>();
    areas
        .iter()
        .copied()
        .find(|area| area.x == saved.work_area_x && area.y == saved.work_area_y)
        .or_else(|| {
            let saved_center_x =
                i64::from(saved.work_area_x) + i64::from(saved.work_area_width.max(1)) / 2;
            let saved_center_y =
                i64::from(saved.work_area_y) + i64::from(saved.work_area_height.max(1)) / 2;
            areas.into_iter().min_by_key(|area| {
                let center_x = i64::from(area.x) + i64::from(area.width.max(1)) / 2;
                let center_y = i64::from(area.y) + i64::from(area.height.max(1)) / 2;
                let dx = center_x - saved_center_x;
                let dy = center_y - saved_center_y;
                dx.saturating_mul(dx).saturating_add(dy.saturating_mul(dy))
            })
        })
}

fn logical_window_position(saved: &StatusWindowPosition, target: WorkAreaGeometry) -> (i32, i32) {
    let saved_scale = i64::from(saved.scale_factor_milli.max(1));
    let target_scale = i64::from(target.scale_factor_milli.max(1));
    let offset_x = i64::from(saved.x) - i64::from(saved.work_area_x);
    let offset_y = i64::from(saved.y) - i64::from(saved.work_area_y);
    let x = i64::from(target.x) + offset_x.saturating_mul(target_scale) / saved_scale;
    let y = i64::from(target.y) + offset_y.saturating_mul(target_scale) / saved_scale;
    (saturating_i32(x), saturating_i32(y))
}

fn default_window_position(width: i32, height: i32, area: WorkAreaGeometry) -> (i32, i32) {
    let x = i64::from(area.x) + i64::from(area.width)
        - i64::from(width)
        - i64::from(STATUS_WINDOW_EDGE_MARGIN);
    let y = i64::from(area.y) + i64::from(area.height)
        - i64::from(height)
        - i64::from(STATUS_WINDOW_EDGE_MARGIN);
    (saturating_i32(x), saturating_i32(y))
}

fn saturating_i32(value: i64) -> i32 {
    value.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
}

fn ensure_window_drag_unlocked(locked: bool) -> Result<(), String> {
    if locked {
        return Err("status center position is locked".to_string());
    }

    Ok(())
}

// Fit the expanded panel on the compact bar's monitor in physical coordinates.
fn settings_window_bounds(anchor: &StatusWindowPosition) -> (i32, i32, u32, u32) {
    let scale = f64::from(anchor.scale_factor_milli.max(1)) / 1_000.0;
    let fit_axis = |start: i32, extent: u32, preferred: f64, position: i32| {
        let extent = i64::from(extent.max(1));
        let margin = i64::from(STATUS_WINDOW_EDGE_MARGIN).min((extent - 1) / 2);
        let size = ((preferred * scale).round() as i64).clamp(1, extent - 2 * margin);
        let first = i64::from(start) + margin;
        let last = i64::from(start) + extent - margin - size;
        (
            saturating_i32(i64::from(position).clamp(first, last)),
            size as u32,
        )
    };
    let (x, width) = fit_axis(anchor.work_area_x, anchor.work_area_width, 380.0, anchor.x);
    let (y, height) = fit_axis(anchor.work_area_y, anchor.work_area_height, 600.0, anchor.y);
    (x, y, width, height)
}

pub(crate) fn expand_settings_window<R: tauri::Runtime>(
    window: &WebviewWindow<R>,
    state: &SharedDesktopProductState<R>,
) -> Result<(), String> {
    if state
        .lock()
        .map_err(|e| e.to_string())?
        .compact_window
        .is_some()
    {
        return Ok(());
    }
    let anchor = capture_status_window_position(window)?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let compact_size = window
        .inner_size()
        .map_err(|e| e.to_string())?
        .to_logical(scale);
    let (x, y, width, height) = settings_window_bounds(&anchor);
    state.lock().map_err(|e| e.to_string())?.compact_window = Some(CompactStatusWindow {
        position: Some(anchor),
        size: compact_size,
    });

    if let Err(error) = window
        .set_position(PhysicalPosition::new(x, y))
        .and_then(|()| window.set_size(tauri::PhysicalSize::new(width, height)))
    {
        restore_compact_window(window, state)?;
        return Err(error.to_string());
    }
    Ok(())
}

pub(crate) fn restore_compact_window<R: tauri::Runtime>(
    window: &WebviewWindow<R>,
    state: &SharedDesktopProductState<R>,
) -> Result<bool, String> {
    let compact = state
        .lock()
        .map_err(|e| e.to_string())?
        .compact_window
        .clone();
    let Some(compact) = compact else {
        return Ok(false);
    };
    window.set_size(compact.size).map_err(|e| e.to_string())?;
    restore_status_window_position_for_window(window, compact.position.as_ref())?;
    state.lock().map_err(|e| e.to_string())?.compact_window = None;
    Ok(true)
}

/// Called from lib.rs setup — delegates shadow suppression to the active policy.
pub(crate) fn disable_dwm_window_shadow(
    window: &WebviewWindow,
    shutdown: std::sync::Arc<std::sync::atomic::AtomicBool>,
) {
    ActivePolicy::disable_shadow(window, shutdown);
}

/// Called from commands/system.rs overlay-policy computation.
pub fn foreground_window_is_fullscreen(window: &WebviewWindow) -> bool {
    ActivePolicy::foreground_is_fullscreen(window)
}

#[tauri::command]
pub fn start_window_drag(
    state: State<'_, SharedDesktopProductState<tauri::Wry>>,
    window: WebviewWindow,
) -> Result<(), String> {
    let locked = state
        .lock()
        .map_err(|_| "status center state lock poisoned".to_string())?
        .preferences
        .lock_position;
    ensure_window_drag_unlocked(locked)?;

    window.start_dragging().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn persist_status_window_position(
    app: tauri::AppHandle,
    state: State<'_, SharedDesktopProductState<tauri::Wry>>,
    window: WebviewWindow,
) -> Result<StatusCenterSettingsPayload, String> {
    persist_status_window_position_for_window(&app, state.inner(), &window)
}

pub(crate) fn persist_status_window_position_for_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &SharedDesktopProductState<R>,
    window: &WebviewWindow<R>,
) -> Result<StatusCenterSettingsPayload, String> {
    {
        let state = state.lock().map_err(|e| e.to_string())?;
        if state.compact_window.is_some() {
            return Ok(StatusCenterSettingsPayload {
                preferences: state.preferences.clone(),
            });
        }
    }
    correct_status_window_position_for_window(window)?;
    let position = capture_status_window_position(window)?;
    let preferences = {
        let mut state = state
            .lock()
            .map_err(|_| "status center state lock poisoned".to_string())?;
        state.preferences.window_position = Some(position);
        state.preferences.clone()
    };

    crate::preferences::persist_status_center_preferences(app, &preferences)?;
    crate::emit_status_center_settings(app, &preferences);

    Ok(StatusCenterSettingsPayload { preferences })
}

#[tauri::command]
pub fn reset_status_window_position(
    app: tauri::AppHandle,
    state: State<'_, SharedDesktopProductState<tauri::Wry>>,
    window: WebviewWindow,
) -> Result<StatusCenterSettingsPayload, String> {
    reset_status_window_position_for_window(&app, state.inner(), &window)
}

pub(crate) fn reset_status_window_position_for_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &SharedDesktopProductState<R>,
    window: &WebviewWindow<R>,
) -> Result<StatusCenterSettingsPayload, String> {
    // A reset during Settings takes effect when the compact bar is restored.
    let expanded = state
        .lock()
        .map_err(|e| e.to_string())?
        .compact_window
        .is_some();
    if !expanded {
        restore_status_window_position_for_window(window, None)?;
    }

    let preferences = {
        let mut state = state
            .lock()
            .map_err(|_| "status center state lock poisoned".to_string())?;
        if let Some(compact) = state.compact_window.as_mut() {
            compact.position = None;
        }
        state.preferences.window_position = None;
        state.preferences.clone()
    };

    crate::preferences::persist_status_center_preferences(app, &preferences)?;
    crate::emit_status_center_settings(app, &preferences);

    Ok(StatusCenterSettingsPayload { preferences })
}

#[tauri::command]
pub fn show_status_center_context_menu(
    app: tauri::AppHandle,
    x: f64,
    y: f64,
) -> Result<(), String> {
    let window = app
        .get_webview_window(crate::STATUS_WINDOW_LABEL)
        .ok_or_else(|| "status center window not found".to_string())?;
    let state = app.state::<SharedDesktopProductState<tauri::Wry>>();
    let state = state
        .lock()
        .map_err(|_| "status center state lock poisoned".to_string())?;
    let menu = state
        .menu_items
        .as_ref()
        .ok_or_else(|| "status center menu not initialized".to_string())?;

    window
        .popup_menu_at(
            &menu.menu,
            tauri::Position::Physical(PhysicalPosition::new(x as i32, y as i32)),
        )
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn get_status_center_settings(
    state: State<'_, SharedDesktopProductState<tauri::Wry>>,
) -> Result<crate::types::StatusCenterSettingsSnapshot, String> {
    let state = state
        .lock()
        .map_err(|_| "status center state lock poisoned".to_string())?;
    Ok(crate::types::StatusCenterSettingsSnapshot {
        preferences: state.preferences.clone(),
        #[cfg(target_os = "linux")]
        window_policy: state
            .menu_items
            .as_ref()
            .map(|menu| menu.window_policy)
            .unwrap_or_default(),
    })
}

#[tauri::command]
pub fn set_status_center_preferences(
    app: tauri::AppHandle,
    state: State<'_, SharedDesktopProductState<tauri::Wry>>,
    preferences: crate::types::DesktopStatusPreferences,
) -> Result<crate::types::StatusCenterSettingsPayload, String> {
    let language_changed = {
        let mut state = state
            .lock()
            .map_err(|_| "status center state lock poisoned".to_string())?;

        if state.preferences.always_float != preferences.always_float
            || state.preferences.avoid_fullscreen != preferences.avoid_fullscreen
        {
            apply_overlay_preferences(&app, &preferences)?;
        }
        let language_changed = state.preferences.language != preferences.language;
        state.preferences = preferences.clone();
        if let Some(menu_items) = &state.menu_items {
            crate::preferences::apply_preference_menu_state(menu_items, &state.preferences);
        }
        language_changed
    };

    if language_changed {
        // Same propagation path as every other preference change: rebuild the
        // tray menu in place when the app language changes.
        crate::tray::rebuild_tray_menu(
            &app,
            crate::types::AppLanguage::from_stored(preferences.language.as_deref()),
        );
    }

    crate::preferences::persist_status_center_preferences(&app, &preferences)?;
    crate::emit_status_center_settings(&app, &preferences);

    Ok(crate::types::StatusCenterSettingsPayload { preferences })
}

#[tauri::command]
pub fn show_status_center_window(app: tauri::AppHandle) -> Result<(), String> {
    crate::toggle_status_center_window(&app);
    Ok(())
}

#[tauri::command]
pub fn open_status_center_settings(app: tauri::AppHandle) -> Result<(), String> {
    crate::request_open_settings(&app, "invoke")
}

#[tauri::command]
pub fn is_status_center_settings_open(
    state: State<'_, SharedDesktopProductState<tauri::Wry>>,
) -> Result<bool, String> {
    Ok(state
        .lock()
        .map_err(|e| e.to_string())?
        .compact_window
        .is_some())
}

#[tauri::command]
pub fn close_status_center_settings(app: tauri::AppHandle) -> Result<(), String> {
    crate::close_status_center_settings(&app)
}

#[tauri::command]
pub fn quit_status_center(
    app: tauri::AppHandle,
    shutdown: State<'_, std::sync::Arc<std::sync::atomic::AtomicBool>>,
) -> Result<(), String> {
    shutdown.store(true, std::sync::atomic::Ordering::SeqCst);
    app.exit(0);
    Ok(())
}

// ---------------------------------------------------------------------------
// Position correction helpers (platform-agnostic core).
// ---------------------------------------------------------------------------
pub fn corrected_window_position(
    left: i32,
    top: i32,
    width: i32,
    height: i32,
    monitors: &[tauri::window::Monitor],
) -> (i32, i32) {
    let mut best: Option<(i32, i32, i64)> = None;

    for monitor in monitors {
        let (candidate_x, candidate_y) =
            fit_position_to_work_area(left, top, width, height, work_area_geometry(monitor));

        if candidate_x == left && candidate_y == top {
            return (left, top);
        }

        let cost = (i64::from(candidate_x) - i64::from(left)).abs()
            + (i64::from(candidate_y) - i64::from(top)).abs();
        if best.map_or(true, |(_, _, best_cost)| cost < best_cost) {
            best = Some((candidate_x, candidate_y, cost));
        }
    }

    best.map(|(x, y, _)| (x, y)).unwrap_or((left, top))
}

fn fit_position_to_work_area(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    area: WorkAreaGeometry,
) -> (i32, i32) {
    (
        clamp_window_axis(x, width, area.x, area.width),
        clamp_window_axis(y, height, area.y, area.height),
    )
}

fn clamp_window_axis(position: i32, window_size: i32, area_start: i32, area_size: i32) -> i32 {
    let remaining = (i64::from(area_size) - i64::from(window_size)).max(0);
    let first = i64::from(area_start) + remaining.min(i64::from(STATUS_WINDOW_EDGE_MARGIN));
    let last = i64::from(area_start) + remaining;
    saturating_i32(i64::from(position).clamp(first, last))
}

// ---------------------------------------------------------------------------
// Tests — pure-function position math only.
// ---------------------------------------------------------------------------
// `clamp_window_axis` and the empty-monitor fast path inside
// `corrected_window_position` have no side effects and are safe to cover in
// unit tests. The `tauri::Monitor` struct's fields are `pub(crate)` in
// Tauri 2, so we cannot construct non-empty monitor slices from a unit test
// — that branch is exercised by the real-desktop integration flow.

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_window_fits_a_scaled_work_area_at_the_displays_edge() {
        let mut anchor = StatusWindowPosition {
            x: -400,
            y: 950,
            work_area_x: -1920,
            work_area_y: 0,
            work_area_width: 1920,
            work_area_height: 1040,
            scale_factor_milli: 1500,
        };
        assert_eq!(settings_window_bounds(&anchor), (-578, 132, 570, 900));
        anchor.work_area_width = 480;
        anchor.work_area_height = 320;
        assert_eq!(settings_window_bounds(&anchor), (-1912, 8, 464, 304));
    }

    #[test]
    fn clamp_window_axis_clamps_within_bounds() {
        let result = clamp_window_axis(0, 100, 0, 1000);
        assert_eq!(result, 8);
    }

    #[test]
    fn clamp_window_axis_clamps_to_max() {
        let result = clamp_window_axis(5000, 100, 0, 1000);
        assert_eq!(result, 900);
    }

    #[test]
    fn clamp_window_axis_returns_start_when_window_too_large() {
        let result = clamp_window_axis(500, 5000, 0, 100);
        assert_eq!(result, 0);
    }

    #[test]
    fn clamp_window_axis_respects_nonzero_area_start() {
        let in_bounds = clamp_window_axis(100, 50, 100, 500);
        assert_eq!(in_bounds, 108);

        let over_max = clamp_window_axis(9999, 50, 100, 500);
        assert_eq!(over_max, 550);
    }

    #[test]
    fn corrected_window_position_returns_unchanged_with_no_monitors() {
        let monitors: &[tauri::window::Monitor] = &[];
        let (x, y) = corrected_window_position(100, 200, 300, 64, monitors);
        assert_eq!((x, y), (100, 200));
    }

    #[test]
    fn detached_display_recovery_survives_a_second_restore() {
        let former = WorkAreaGeometry {
            x: 30_000,
            y: 20_000,
            width: 5_000,
            height: 3_000,
            scale_factor_milli: 1_000,
        };
        let current = WorkAreaGeometry {
            x: -2_000,
            y: 48,
            width: 2_000,
            height: 1_200,
            scale_factor_milli: 2_000,
        };
        let old = position_in_work_area(34_200, 20_144, former);
        let recovered = restored_position(Some(&old), 606, 128, current);
        assert_eq!(recovered, position_in_work_area(-606, 336, current));
        assert_eq!(
            restored_position(Some(&recovered), 606, 128, current),
            recovered
        );
        assert_eq!(clamp_window_axis(i32::MAX, 303, -50, 304), -49);
    }

    #[test]
    fn logical_position_scales_with_dpi_changes() {
        let saved = StatusWindowPosition {
            x: 400,
            y: 300,
            work_area_x: 0,
            work_area_y: 0,
            work_area_width: 1_920,
            work_area_height: 1_040,
            scale_factor_milli: 1_000,
        };
        let target = WorkAreaGeometry {
            x: 100,
            y: 200,
            width: 2_560,
            height: 1_440,
            scale_factor_milli: 1_250,
        };

        assert_eq!(logical_window_position(&saved, target), (600, 575));
    }

    #[test]
    fn logical_position_handles_invalid_saved_scale_safely() {
        let saved = StatusWindowPosition {
            x: i32::MAX,
            y: i32::MIN,
            work_area_x: 0,
            work_area_y: 0,
            work_area_width: 1,
            work_area_height: 1,
            scale_factor_milli: 0,
        };
        let target = WorkAreaGeometry {
            x: 10,
            y: 20,
            width: 100,
            height: 100,
            scale_factor_milli: 1_000,
        };

        let (x, y) = logical_window_position(&saved, target);
        assert_eq!(x, i32::MAX);
        assert_eq!(y, i32::MIN);
    }

    #[test]
    fn default_position_uses_work_area_edges_and_margin() {
        let area = WorkAreaGeometry {
            x: -1_920,
            y: 0,
            width: 1_920,
            height: 1_040,
            scale_factor_milli: 1_000,
        };

        assert_eq!(default_window_position(303, 64, area), (-311, 968));
    }

    #[test]
    fn locked_window_rejects_native_drag_start() {
        assert!(ensure_window_drag_unlocked(true).is_err());
        assert!(ensure_window_drag_unlocked(false).is_ok());
    }
}
