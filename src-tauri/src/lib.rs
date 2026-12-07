mod commands;
mod media;
mod monitoring;
mod preferences;
mod tray;
mod types;
mod window;

#[cfg(all(target_os = "macos", feature = "macos-window-check"))]
#[doc(hidden)]
#[path = "../examples/support/macos_window_check.rs"]
pub mod macos_window_check;

pub use crate::types::*;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::menu::{CheckMenuItemBuilder, MenuBuilder};
use tauri::{Emitter, Manager, WindowEvent};

#[cfg(not(any(target_os = "android", target_os = "ios", target_os = "linux")))]
use tauri_plugin_autostart::MacosLauncher;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

// ---------------------------------------------------------------------------
// Constants (kept in lib.rs as crate-wide singletons).
// ---------------------------------------------------------------------------
const STATUS_WINDOW_LABEL: &str = "main";
const STATUS_CENTER_MENU_ACTION_EVENT: &str = "status-center://menu-action";
const STATUS_CENTER_SETTINGS_EVENT: &str = "status-center://settings";
const STATUS_CENTER_OPEN_SETTINGS_EVENT: &str = "status-center://open-settings";
const GLOBAL_SHORTCUT_RECALL: &str = "Alt+Shift+Space";

const MENU_REFRESH_DATA: &str = "refresh-data";
const MENU_ALWAYS_FLOAT: &str = "always-float";
const MENU_AVOID_FULLSCREEN: &str = "avoid-fullscreen";
const MENU_LOCK_POSITION: &str = "lock-position";
const MENU_RESET_POSITION: &str = "reset-position";
const MENU_OPEN_SETTINGS: &str = "open-settings";
const MENU_QUIT: &str = "quit";

// ---------------------------------------------------------------------------
// Crate-wide helpers.
// ---------------------------------------------------------------------------
fn unix_time_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis().min(u128::from(u64::MAX)) as u64)
        .unwrap_or(0)
}

pub(crate) fn clamp_percent(value: f64) -> u8 {
    if !value.is_finite() {
        return 0;
    }

    value.round().clamp(0.0, 100.0) as u8
}

// ---------------------------------------------------------------------------
// Tray menu construction + event routing (kept in lib.rs as run() glue).
// ---------------------------------------------------------------------------
/// Builds the in-window status-center context menu. Labels follow the stored
/// language preference (same [`AppLanguage`] source as the tray menu, English
/// fallback) via the bounded table in `crate::tray`; the check states come
/// from the current preferences. The result is cached in
/// `DesktopProductState::menu_items` at startup, so language changes swap the
/// cached menu through [`rebuild_status_center_menu`] instead of rebuilding
/// per right-click.
fn create_status_center_menu<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    preferences: &DesktopStatusPreferences,
) -> Result<StatusCenterMenuItems<R>, tauri::Error> {
    let labels = crate::tray::status_center_menu_labels(AppLanguage::from_stored(
        preferences.language.as_deref(),
    ));
    #[cfg(target_os = "linux")]
    let window_policy =
        crate::window::linux::policy_support(app.get_webview_window(STATUS_WINDOW_LABEL).as_ref());
    #[cfg(not(target_os = "linux"))]
    let window_policy = WindowPolicySupport {
        always_float: true,
        avoid_fullscreen: true,
    };
    let always_float = CheckMenuItemBuilder::with_id(MENU_ALWAYS_FLOAT, labels.always_float)
        .enabled(window_policy.always_float)
        .checked(window_policy.always_float && preferences.always_float)
        .build(app)?;
    let avoid_fullscreen =
        CheckMenuItemBuilder::with_id(MENU_AVOID_FULLSCREEN, labels.avoid_fullscreen)
            .enabled(window_policy.avoid_fullscreen)
            .checked(window_policy.avoid_fullscreen && preferences.avoid_fullscreen)
            .build(app)?;
    let lock_position = CheckMenuItemBuilder::with_id(MENU_LOCK_POSITION, labels.lock_position)
        .checked(preferences.lock_position)
        .build(app)?;

    let menu = MenuBuilder::new(app)
        .text(MENU_REFRESH_DATA, labels.refresh_data)
        .item(&always_float)
        .item(&avoid_fullscreen)
        .item(&lock_position)
        .separator()
        .text(MENU_RESET_POSITION, labels.reset_position)
        .text(MENU_OPEN_SETTINGS, labels.open_settings)
        .separator()
        .text(MENU_QUIT, labels.quit)
        .build()?;

    Ok(StatusCenterMenuItems {
        window_policy,
        menu,
        always_float,
        avoid_fullscreen,
        lock_position,
    })
}

/// Rebuilds the in-window status-center context menu in place after the
/// language preference changes — the counterpart of
/// `crate::tray::rebuild_tray_menu` for the tray menu. The menu is cached at
/// startup, so a language change swaps the cached items; labels are
/// re-derived from the already-updated stored preferences (which also carries
/// the current check states). A rebuild failure leaves the previous menu in
/// place, so the context menu keeps a usable menu in the prior language.
pub(crate) fn rebuild_status_center_menu<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let Some(shared_state) = app.try_state::<SharedDesktopProductState<R>>() else {
        return;
    };
    let Ok(mut state) = shared_state.lock() else {
        return;
    };
    if let Ok(menu_items) = create_status_center_menu(app, &state.preferences) {
        state.menu_items = Some(menu_items);
    }
}

fn emit_status_center_settings<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    preferences: &DesktopStatusPreferences,
) {
    let _ = app.emit_to(
        STATUS_WINDOW_LABEL,
        STATUS_CENTER_SETTINGS_EVENT,
        StatusCenterSettingsPayload {
            preferences: preferences.clone(),
        },
    );
}

fn emit_open_settings_requested<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    source: &'static str,
) {
    let _ = app.emit_to(
        STATUS_WINDOW_LABEL,
        STATUS_CENTER_OPEN_SETTINGS_EVENT,
        StatusCenterOpenSettingsPayload { source },
    );
}

fn emit_status_center_action<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    action: &'static str,
    checked: Option<bool>,
) {
    let _ = app.emit_to(
        STATUS_WINDOW_LABEL,
        STATUS_CENTER_MENU_ACTION_EVENT,
        StatusCenterMenuActionPayload { action, checked },
    );
}

fn request_open_settings<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    source: &'static str,
) -> Result<(), String> {
    let window = app
        .get_webview_window(STATUS_WINDOW_LABEL)
        .ok_or_else(|| "status center window not found".to_string())?;
    reveal_status_center_window(app);
    crate::commands::window::expand_settings_window(
        &window,
        &app.state::<SharedDesktopProductState<R>>(),
    )?;
    emit_open_settings_requested(app, source);
    emit_status_center_action(app, "open-settings", None);
    Ok(())
}

fn close_status_center_settings<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<(), String> {
    let window = app
        .get_webview_window(STATUS_WINDOW_LABEL)
        .ok_or_else(|| "status center window not found".to_string())?;
    if crate::commands::window::restore_compact_window(
        &window,
        &app.state::<SharedDesktopProductState<R>>(),
    )? {
        let _ = app.emit_to(STATUS_WINDOW_LABEL, "status-center://settings-closed", ());
    }
    Ok(())
}

fn handle_status_center_menu_event(
    app: &tauri::AppHandle,
    state: &SharedDesktopProductState<tauri::Wry>,
    id: &str,
) {
    if id == MENU_OPEN_SETTINGS || id == crate::tray::TRAY_MENU_OPEN_SETTINGS {
        let source = if id == MENU_OPEN_SETTINGS {
            "menu"
        } else {
            "tray"
        };
        let _ = request_open_settings(app, source);
        return;
    }
    if id == MENU_RESET_POSITION {
        if let Some(window) = app.get_webview_window(STATUS_WINDOW_LABEL) {
            let _ = crate::commands::window::reset_status_window_position_for_window(
                app, state, &window,
            );
        }
        emit_status_center_action(app, "reset-position", None);
        return;
    }

    let Ok(mut state) = state.lock() else {
        return;
    };
    let mut preferences_changed = false;

    match id {
        crate::tray::TRAY_MENU_SHOW_STATUS_CENTER => reveal_status_center_window(app),
        MENU_REFRESH_DATA => emit_status_center_action(app, "refresh-data", None),
        MENU_ALWAYS_FLOAT | MENU_AVOID_FULLSCREEN => {
            let mut next = state.preferences.clone();
            let (action, checked) = if id == MENU_ALWAYS_FLOAT {
                next.always_float = !next.always_float;
                ("toggle-always-float", next.always_float)
            } else {
                next.avoid_fullscreen = !next.avoid_fullscreen;
                ("toggle-avoid-fullscreen", next.avoid_fullscreen)
            };
            if let Err(error) = crate::commands::window::apply_overlay_preferences(app, &next) {
                log::warn!("Could not apply native overlay preference: {error}");
                if let Some(menu_items) = &state.menu_items {
                    crate::preferences::apply_preference_menu_state(menu_items, &state.preferences);
                }
                return;
            }
            state.preferences = next;
            preferences_changed = true;
            if let Some(menu_items) = &state.menu_items {
                crate::preferences::apply_preference_menu_state(menu_items, &state.preferences);
            }
            emit_status_center_settings(app, &state.preferences);
            emit_status_center_action(app, action, Some(checked));
        }
        MENU_LOCK_POSITION => {
            state.preferences.lock_position = !state.preferences.lock_position;
            preferences_changed = true;
            if let Some(menu_items) = &state.menu_items {
                crate::preferences::apply_preference_menu_state(menu_items, &state.preferences);
            }
            emit_status_center_settings(app, &state.preferences);
            emit_status_center_action(
                app,
                "toggle-lock-position",
                Some(state.preferences.lock_position),
            );
        }
        MENU_QUIT => {
            emit_status_center_action(app, "quit", None);
            if let Some(shutdown) = app.try_state::<Arc<AtomicBool>>() {
                shutdown.store(true, Ordering::SeqCst);
            }
            app.exit(0);
        }
        _ => {}
    }

    if preferences_changed {
        let _ = crate::preferences::persist_status_center_preferences(app, &state.preferences);
    }
}

fn reveal_status_center_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window(STATUS_WINDOW_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = crate::commands::window::correct_status_window_position_for_window(&window);
        let _ = window.set_focus();
    }
}

fn hide_status_center_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window(STATUS_WINDOW_LABEL) {
        let _ = close_status_center_settings(app);
        let _ = window.hide();
    }
}

fn toggle_status_center_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window(STATUS_WINDOW_LABEL) {
        let is_visible = window.is_visible().unwrap_or(false);
        let is_minimized = window.is_minimized().unwrap_or(false);

        if is_visible && !is_minimized {
            hide_status_center_window(app);
            return;
        }
    }

    reveal_status_center_window(app);
}

// ---------------------------------------------------------------------------
// Application entry point.
// ---------------------------------------------------------------------------
fn app_context() -> tauri::Context<tauri::Wry> {
    // The macOS macro embeds one Info.plist symbol per binary. Both entry
    // points need a fresh Context but must share the same macro expansion.
    tauri::generate_context!()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = app_context();
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    let context = {
        let mut context = context;
        // Login registrations pass this flag. Set visibility before creating
        // the native window so login never flashes an empty WebView.
        if std::env::args_os().skip(1).any(|arg| arg == "--minimized") {
            if let Some(window) = context
                .config_mut()
                .app
                .windows
                .iter_mut()
                .find(|window| window.label == STATUS_WINDOW_LABEL)
            {
                window.visible = false;
            }
        }
        context
    };
    let desktop_product_state: SharedDesktopProductState<tauri::Wry> =
        Arc::new(Mutex::new(DesktopProductState::default()));
    let setup_state = Arc::clone(&desktop_product_state);
    let app_shutdown: Arc<AtomicBool> = Arc::new(AtomicBool::new(false));
    let shadow_shutdown = Arc::clone(&app_shutdown);

    tauri::Builder::default()
        .manage(desktop_product_state.clone())
        .manage(app_shutdown.clone())
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            app.handle().plugin(tauri_plugin_opener::init())?;

            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                app.handle()
                    .plugin(tauri_plugin_global_shortcut::Builder::new().build())?;
                let registration =
                    app.global_shortcut()
                        .on_shortcut(GLOBAL_SHORTCUT_RECALL, |app, _, event| {
                            if event.state == ShortcutState::Pressed {
                                reveal_status_center_window(app);
                            }
                        });
                #[cfg(target_os = "linux")]
                if registration.is_err() {
                    // A session can reserve the chord or have no Space mapping.
                    // The window and its tray remain usable in that session.
                    log::warn!("The global recall shortcut is unavailable in this desktop session");
                }
                #[cfg(not(target_os = "linux"))]
                registration?;
            }

            #[cfg(not(any(target_os = "android", target_os = "ios", target_os = "linux")))]
            app.handle().plugin(tauri_plugin_autostart::init(
                MacosLauncher::LaunchAgent,
                Some(vec!["--minimized"]),
            ))?;

            let mut preferences = crate::preferences::load_status_center_preferences(app.handle());
            let status_window = app.get_webview_window(STATUS_WINDOW_LABEL);
            if let Some(window) = status_window.as_ref() {
                let restored = crate::commands::window::restore_status_window_position_for_window(
                    window,
                    preferences.window_position.as_ref(),
                );
                match (restored, preferences.window_position.as_mut()) {
                    (Ok(Some(position)), Some(saved)) if position != *saved => {
                        *saved = position;
                        if let Err(error) = crate::preferences::persist_status_center_preferences(
                            app.handle(),
                            &preferences,
                        ) {
                            log::warn!("Could not save recovered status window position: {error}");
                        }
                    }
                    (Err(error), _) => {
                        log::warn!("Could not restore status window position: {error}")
                    }
                    _ => {}
                }
            }
            let menu_items = create_status_center_menu(app.handle(), &preferences)?;
            crate::tray::attach_tray(app.handle(), &preferences, toggle_status_center_window)?;

            if let Ok(mut state) = setup_state.lock() {
                state.preferences = preferences.clone();
                state.menu_items = Some(menu_items);
            }

            if let Some(window) = status_window {
                crate::commands::window::disable_dwm_window_shadow(&window, shadow_shutdown);
                if let Err(error) =
                    crate::commands::window::apply_overlay_preferences(app.handle(), &preferences)
                {
                    log::warn!("Could not restore native overlay preference: {error}");
                }

                let app_handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        hide_status_center_window(&app_handle);
                    }
                });
            }

            emit_status_center_settings(app.handle(), &preferences);

            let app_shutdown = app.handle().state::<Arc<AtomicBool>>().inner().clone();

            monitoring::start_clipboard_monitor(app.handle().clone(), Arc::clone(&app_shutdown));
            monitoring::start_focus_monitor(app.handle().clone(), Arc::clone(&app_shutdown));
            monitoring::start_media_monitor(app.handle(), Arc::clone(&app_shutdown));
            monitoring::start_download_monitor(app.handle().clone(), Arc::clone(&app_shutdown));

            Ok(())
        })
        .on_menu_event({
            let desktop_product_state = desktop_product_state.clone();
            move |app, event| {
                handle_status_center_menu_event(app, &desktop_product_state, event.id().as_ref());
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::diagnostics::get_app_runtime_metadata,
            commands::media::get_media_session_status,
            commands::system::get_system_performance,
            commands::system::get_overlay_policy,
            commands::window::set_status_window_floating,
            commands::window::correct_status_window_position,
            commands::window::start_window_drag,
            commands::window::persist_status_window_position,
            commands::window::reset_status_window_position,
            commands::window::show_status_center_context_menu,
            commands::window::get_status_center_settings,
            commands::window::set_status_center_preferences,
            commands::window::show_status_center_window,
            commands::window::open_status_center_settings,
            commands::window::is_status_center_settings_open,
            commands::window::close_status_center_settings,
            commands::window::quit_status_center,
            commands::clipboard::set_clipboard_content,
            commands::media::media_control,
            commands::focus::get_focus_assist_state,
            commands::focus::get_notification_summary,
            commands::focus::stop_focus_session,
            commands::system::pause_download,
            commands::system::resume_download,
            commands::system::cancel_download,
            commands::system::install_update,
            commands::system::dismiss_notification,
            commands::system::get_download_state,
            commands::autostart::get_autostart_enabled,
            commands::autostart::set_autostart_enabled
        ])
        .build(context)
        .expect("error while building tauri application")
        .run(|_app, _event| {
            // Finder and the Dock send reopen to the existing process. The
            // menu bar status item can count as a visible AppKit window.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                reveal_status_center_window(_app);
            }
        });
}
