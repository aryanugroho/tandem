//! The menu bar item and the panel that drops from it. What they say is decided in TypeScript.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use tauri::image::Image;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Rect, Window, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// The name of both the tray item and the panel's window.
const ID: &str = "menubar";
const WIDTH: f64 = 420.0;

#[derive(Default)]
pub struct MenuBar {
    /// While the item is in the menu bar, closing the window keeps Tandem running.
    shown: AtomicBool,
    /// When the panel last closed by itself, so the click that took its focus does not open it again.
    left: Mutex<Option<Instant>>,
}

fn keys() -> Shortcut {
    Shortcut::new(Some(Modifiers::ALT), Code::Space)
}

/// The mark's two circles, as a picture macOS tints itself: only the alpha counts.
fn mark(size: u32) -> Vec<u8> {
    // In the mark's own 16-wide box the circles span 3.2 to 12.8.
    let unit = 9.6 / size as f32;
    let cover = |x: f32, y: f32, cx: f32, cy: f32| (0.5 + (3.0 - (x - cx).hypot(y - cy)) / unit).clamp(0.0, 1.0);
    (0..size * size)
        .flat_map(|at| {
            let x = 3.2 + ((at % size) as f32 + 0.5) * unit;
            let y = 3.2 + ((at / size) as f32 + 0.5) * unit;
            let front = cover(x, y, 6.2, 9.8);
            let back = cover(x, y, 9.8, 6.2) * 0.55;
            [0, 0, 0, ((front + back * (1.0 - front)) * 255.0).round() as u8]
        })
        .collect()
}

pub fn shortcut_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| {
            if event.state() == ShortcutState::Pressed {
                toggle(app, None);
            }
        })
        .build()
}

/// Makes the item, out of sight until the window says what it should read.
pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    let tray = TrayIconBuilder::with_id(ID)
        .icon_templated(Image::new_owned(mark(36), 36, 36))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event {
                toggle(tray.app_handle(), Some(rect));
            }
        })
        .build(app)?;
    tray.set_visible(false)
}

/// Opens the panel under the item, or closes it. `clicked` is where the item was clicked, if it was.
fn toggle(app: &AppHandle, clicked: Option<Rect>) {
    let Some(panel) = app.get_webview_window(ID) else { return };
    if panel.is_visible().unwrap_or(false) {
        let _ = panel.hide();
        return;
    }
    let left = *app.state::<MenuBar>().left.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if clicked.is_some() && left.is_some_and(|left| left.elapsed() < Duration::from_millis(300)) {
        return;
    }
    let item = clicked.or_else(|| app.tray_by_id(ID).and_then(|tray| tray.rect().ok().flatten()));
    if let (Some(item), Ok(scale), Ok(size)) = (item, panel.scale_factor(), panel.outer_size()) {
        let corner = item.position.to_physical::<f64>(scale);
        let item = item.size.to_physical::<f64>(scale);
        let _ = panel.set_position(PhysicalPosition::new(corner.x + item.width - f64::from(size.width), corner.y + item.height));
    }
    let _ = panel.show();
    let _ = panel.set_focus();
}

pub fn show_main(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

fn hide_panel(app: &AppHandle) {
    if let Some(panel) = app.get_webview_window(ID) {
        let _ = panel.hide();
    }
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    match event {
        WindowEvent::Focused(false) if window.label() == ID && window.is_visible().unwrap_or(false) => {
            *app.state::<MenuBar>().left.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(Instant::now());
            let _ = window.hide();
        }
        WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
            if app.state::<MenuBar>().shown.load(Ordering::Relaxed) {
                api.prevent_close();
                let _ = window.hide();
            } else {
                // The panel's hidden window would otherwise keep an app with nothing to show.
                app.exit(0);
            }
        }
        // ⌘W on the panel: a closed window could not be opened again.
        WindowEvent::CloseRequested { api, .. } if window.label() == ID => {
            api.prevent_close();
            let _ = window.hide();
        }
        _ => {}
    }
}

#[tauri::command]
pub async fn menubar_tray(app: AppHandle, text: Option<String>) {
    let Some(tray) = app.tray_by_id(ID) else { return };
    let shown = text.is_some();
    app.state::<MenuBar>().shown.store(shown, Ordering::Relaxed);
    let _ = tray.set_visible(shown);
    let _ = tray.set_title(Some(text.unwrap_or_default()));
    let shortcuts = app.global_shortcut();
    if !shown {
        let _ = shortcuts.unregister(keys());
        hide_panel(&app);
    } else if !shortcuts.is_registered(keys()) {
        // Another app may hold the keys: the item still works by clicking it.
        let _ = shortcuts.register(keys());
    }
}

#[tauri::command]
pub async fn menubar_shortcut(app: AppHandle) -> bool {
    app.global_shortcut().is_registered(keys())
}

#[tauri::command]
pub async fn menubar_hide(app: AppHandle) {
    hide_panel(&app);
}

#[tauri::command]
pub async fn menubar_resize(app: AppHandle, height: f64) {
    if let Some(panel) = app.get_webview_window(ID) {
        let _ = panel.set_size(LogicalSize::new(WIDTH, height.clamp(80.0, 720.0)));
    }
}

#[tauri::command]
pub async fn menubar_open(app: AppHandle, target: serde_json::Value) {
    hide_panel(&app);
    show_main(&app);
    let _ = app.emit_to("main", "menubar-open", target);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draws_the_two_circles_on_nothing() {
        let picture = mark(36);
        let alpha = |x: usize, y: usize| picture[(y * 36 + x) * 4 + 3];
        assert_eq!(picture.len(), 36 * 36 * 4);
        assert_eq!(alpha(0, 0), 0);
        assert_eq!(alpha(11, 24), 255);
        assert_eq!(alpha(24, 11), 140);
    }
}
