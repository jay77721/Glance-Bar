#[cfg(target_os = "macos")]
fn main() {
    app_lib::macos_window_check::run();
}

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("The window-level check requires a macOS desktop.");
    std::process::exit(1);
}
