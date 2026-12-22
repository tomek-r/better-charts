//! Shows the mouse pointer again after a key handled outside a text field.

/// Asks macOS to show the pointer again. The WebView hides it while the page handles a key outside a text
/// field, and asks again on every repeat of a held key; the key stays consumed so macOS does not beep.
/// Every other platform never hides the pointer, so it does nothing.
#[tauri::command]
pub fn show_mouse_pointer() {
    #[cfg(target_os = "macos")]
    objc2_app_kit::NSCursor::setHiddenUntilMouseMoves(false);
}
