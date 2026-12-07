#[tauri::command]
pub fn set_clipboard_content(text: String) -> Result<(), String> {
    let mut clipboard =
        arboard::Clipboard::new().map_err(|e| format!("clipboard init failed: {e}"))?;
    clipboard
        .set_text(&text)
        .map_err(|e| format!("clipboard write failed: {e}"))?;
    Ok(())
}
