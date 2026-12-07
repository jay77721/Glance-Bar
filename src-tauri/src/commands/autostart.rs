#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn get_autostart_enabled(
    autostart: tauri::State<'_, tauri_plugin_autostart::AutoLaunchManager>,
) -> bool {
    autostart.is_enabled().unwrap_or(false)
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn set_autostart_enabled(
    autostart: tauri::State<'_, tauri_plugin_autostart::AutoLaunchManager>,
    enabled: bool,
) -> Result<(), String> {
    if enabled {
        autostart
            .enable()
            .map_err(|e| format!("enable autostart failed: {e}"))?;
    } else {
        autostart
            .disable()
            .map_err(|e| format!("disable autostart failed: {e}"))?;
    }
    Ok(())
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn get_autostart_enabled(app: tauri::AppHandle) -> bool {
    linux::entry_path(&app).is_ok_and(|path| linux::is_enabled(&path))
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn set_autostart_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), &'static str> {
    let entry = linux::entry_path(&app)?;
    if enabled {
        use tauri::Manager;
        let executable = match app.env().appimage {
            Some(path) => std::path::PathBuf::from(path),
            None => std::env::current_exe()
                .map_err(|_| "enable autostart failed: executable unavailable")?,
        };
        linux::enable(&entry, &executable, &app.package_info().name)
    } else {
        linux::disable(&entry)
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use gio::glib::{FileError, KeyFile, KeyFileFlags};
    use std::io::ErrorKind;
    use std::path::{Path, PathBuf};
    use tauri::Manager;

    const GROUP: &str = "Desktop Entry";
    const ENABLE_DENIED: &str = "enable autostart failed: permission denied";
    const DISABLE_DENIED: &str = "disable autostart failed: permission denied";

    pub(super) fn entry_path(app: &tauri::AppHandle) -> Result<PathBuf, &'static str> {
        // Preserve the plugin's filename for users with an existing registration.
        app.path()
            .config_dir()
            .map(|dir| {
                dir.join("autostart")
                    .join(format!("{}.desktop", app.package_info().name))
            })
            .map_err(|_| "autostart configuration directory unavailable")
    }

    pub(super) fn is_enabled(path: &Path) -> bool {
        let entry = KeyFile::new();
        entry.load_from_file(path, KeyFileFlags::NONE).is_ok()
            && entry
                .string(GROUP, "Type")
                .is_ok_and(|ty| ty == "Application")
            && !entry.boolean(GROUP, "Hidden").unwrap_or(false)
    }

    fn permission_denied(error: &std::io::Error) -> bool {
        matches!(
            error.raw_os_error().map(gio::io_error_from_errno),
            Some(gio::IOErrorEnum::PermissionDenied | gio::IOErrorEnum::ReadOnly)
        )
    }

    pub(super) fn disable(path: &Path) -> Result<(), &'static str> {
        match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
            Err(e) if permission_denied(&e) => Err(DISABLE_DENIED),
            Err(_) => Err("disable autostart failed: entry unavailable"),
        }
    }

    pub(super) fn enable(path: &Path, executable: &Path, name: &str) -> Result<(), &'static str> {
        let executable = executable
            .to_str()
            .ok_or("enable autostart failed: unsupported executable path")?;
        // Desktop Entry Exec quoting precedes key-file escaping. A literal percent
        // is doubled so a path cannot be interpreted as a launch field code.
        // GLib checks the executable token before expanding literal %% sequences.
        // Keep that token independent of a percent-bearing AppImage path.
        let mut exec = if executable.contains('%') {
            String::from("/usr/bin/env \"")
        } else {
            String::from("\"")
        };
        for ch in executable.chars() {
            match ch {
                '"' | '\\' | '$' | '`' => exec.push('\\'),
                '%' => exec.push('%'),
                _ => {}
            }
            exec.push(ch);
        }
        exec.push_str("\" --minimized");
        let entry = KeyFile::new();
        entry.set_string(GROUP, "Type", "Application");
        entry.set_string(GROUP, "Name", name);
        entry.set_string(GROUP, "Exec", &exec);
        std::fs::create_dir_all(
            path.parent()
                .ok_or("enable autostart failed: directory unavailable")?,
        )
        .map_err(|e| {
            if permission_denied(&e) {
                ENABLE_DENIED
            } else {
                "enable autostart failed: directory unavailable"
            }
        })?;
        entry
            .save_to_file(path)
            .map_err(|e| match e.kind::<FileError>() {
                Some(FileError::Acces | FileError::Perm | FileError::Rofs) => ENABLE_DENIED,
                _ => "enable autostart failed: entry unavailable",
            })
    }

    #[test]
    fn desktop_launcher_preserves_the_executable_and_login_argument() {
        use gio::prelude::*;
        use std::os::unix::fs::PermissionsExt;

        let dir = gio::glib::mkdtemp(std::env::temp_dir().join("glance-autostart-XXXXXX")).unwrap();
        let executable = dir.join("Glance %f ` $ \\ \".AppImage");
        let entry = dir.join("custom config/autostart/Glance Bar.desktop");
        let recording = dir.join("launched");
        std::fs::write(
            &executable,
            "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"${0%/*}/launched\"\n",
        )
        .unwrap();
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700)).unwrap();
        enable(&entry, &executable, "Glance Bar").unwrap();
        assert!(is_enabled(&entry));
        let launcher = gio::DesktopAppInfo::from_filename(&entry).unwrap();
        launcher
            .launch(&[], None::<&gio::AppLaunchContext>)
            .unwrap();
        for _ in 0..100 {
            if std::fs::read_to_string(&recording).is_ok_and(|args| args == "--minimized\n") {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(
            std::fs::read_to_string(&recording).unwrap(),
            "--minimized\n"
        );

        // Existing registrations written by the previous plugin keep working;
        // an explicitly hidden registration is disabled under the XDG spec.
        std::fs::write(&entry, "[Desktop Entry]\nType=Application\nName=Glance Bar\nExec=/usr/bin/glance-bar --minimized\n").unwrap();
        assert!(is_enabled(&entry));
        std::fs::write(&entry, "[Desktop Entry]\nType=Application\nHidden=true\n").unwrap();
        assert!(!is_enabled(&entry));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn failed_changes_return_bounded_login_errors() {
        use std::fs::{self, Permissions};
        use std::os::unix::fs::PermissionsExt;

        let config = gio::glib::mkdtemp(std::env::temp_dir().join("private-login-XXXXXX")).unwrap();
        let directory = config.join("autostart");
        let entry = directory.join("Glance Bar.desktop");
        let exe = Path::new("/usr/bin/glance-bar");

        // An entry that is a directory fails even for privileged test users.
        fs::create_dir_all(&entry).unwrap();
        assert_eq!(
            enable(&entry, exe, "Glance Bar"),
            Err("enable autostart failed: entry unavailable")
        );
        assert_eq!(
            disable(&entry),
            Err("disable autostart failed: entry unavailable")
        );
        fs::remove_dir(&entry).unwrap();

        // A user without write permission cannot create or delete the registration.
        fs::set_permissions(&directory, Permissions::from_mode(0o555)).unwrap();
        let probe = directory.join("write-probe");
        if fs::write(&probe, b"").is_err() {
            assert_eq!(enable(&entry, exe, "Glance Bar"), Err(ENABLE_DENIED));
            assert!(!entry.exists());
            fs::set_permissions(&directory, Permissions::from_mode(0o700)).unwrap();
            enable(&entry, exe, "Glance Bar").unwrap();
            fs::set_permissions(&directory, Permissions::from_mode(0o555)).unwrap();
            assert_eq!(disable(&entry), Err(DISABLE_DENIED));
            assert!(is_enabled(&entry));
        }
        fs::set_permissions(&directory, Permissions::from_mode(0o700)).unwrap();
        disable(&entry).unwrap();
        fs::remove_dir_all(config).unwrap();
    }
}
