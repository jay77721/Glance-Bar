// Build only for the opt-in macOS CI example. Exercise the product menu and
// Settings command on a live webview with no frontend overlay polling.
use crate::{
    DesktopStatusPreferences, SharedDesktopProductState, MENU_ALWAYS_FLOAT, STATUS_WINDOW_LABEL,
};
use std::error::Error;
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::Manager;

fn check_window(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
) -> Result<(), Box<dyn Error>> {
    let preferences = DesktopStatusPreferences {
        always_float: false,
        avoid_fullscreen: false,
        ..Default::default()
    };
    let state = app.state::<SharedDesktopProductState<tauri::Wry>>();
    crate::commands::window::set_status_center_preferences(
        app.clone(),
        state,
        preferences.clone(),
    )?;
    if window.is_always_on_top()? {
        return Err("expected the new window to start at its ordinary level".into());
    }

    let saved = crate::preferences::status_center_preferences_path(app)?;
    for (source, floating) in [
        ("menu", true),
        ("menu", false),
        ("settings", true),
        ("settings", false),
    ] {
        if source == "menu" {
            let (done, recv) = mpsc::sync_channel(1);
            let handle = app.clone();
            app.run_on_main_thread(move || {
                let state = handle.state::<SharedDesktopProductState<tauri::Wry>>();
                crate::handle_status_center_menu_event(&handle, &state, MENU_ALWAYS_FLOAT);
                let _ = done.send(());
            })?;
            recv.recv_timeout(Duration::from_secs(5))?;
        } else {
            let next = DesktopStatusPreferences {
                always_float: floating,
                ..preferences.clone()
            };
            crate::commands::window::set_status_center_preferences(
                app.clone(),
                app.state::<SharedDesktopProductState<tauri::Wry>>(),
                next,
            )?;
        }
        let deadline = Instant::now() + Duration::from_secs(5);
        while window.is_always_on_top()? != floating {
            if Instant::now() >= deadline {
                return Err(
                    format!("{source} did not apply native always-on-top={floating}").into(),
                );
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        let persisted: DesktopStatusPreferences = serde_json::from_slice(&std::fs::read(&saved)?)?;
        if persisted.always_float != floating || persisted.avoid_fullscreen {
            return Err(
                format!("{source} did not persist the observed overlay preferences").into(),
            );
        }
        println!("Observed and persisted native always-on-top={floating} from {source} with fullscreen avoidance disabled");
    }
    Ok(())
}

pub fn run() {
    let mut context = crate::app_context();
    context.config_mut().app.windows.clear();
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    context.config_mut().identifier = format!("com.glance.bar.window-check.{nonce}");
    let app = tauri::Builder::default()
        .manage(SharedDesktopProductState::<tauri::Wry>::default())
        .setup(|app| {
            let window = tauri::WebviewWindowBuilder::new(
                app,
                STATUS_WINDOW_LABEL,
                tauri::WebviewUrl::External("about:blank".parse()?),
            )
            .title("Glance Bar window level check")
            .always_on_top(false)
            .build()?;
            let path = crate::preferences::status_center_preferences_path(app.handle())?;
            let dir = path
                .parent()
                .ok_or("missing check configuration directory")?
                .to_owned();
            std::fs::create_dir(&dir)?;
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let result = check_window(&handle, &window);
                let _ = std::fs::remove_file(path);
                let _ = std::fs::remove_dir(dir);
                if let Err(error) = result {
                    eprintln!("{error}");
                    handle.exit(1);
                } else {
                    handle.exit(0);
                }
            });
            Ok(())
        })
        .build(context)
        .expect("could not start the macOS window-level check");
    std::process::exit(app.run_return(|_, _| {}));
}
