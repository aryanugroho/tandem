//! The shell runs the daemon, tells the UI where it listens, and holds the menu bar item and the notch. Everything else is in TypeScript.

mod daemon;
mod menubar;
mod notch;

use std::sync::Mutex;

use daemon::Daemon;
use tauri::Manager;

/// Kept for the life of the app: the daemon stops when the pipe to its stdin closes.
struct Shared(Mutex<Daemon>);

fn daemon(app: &tauri::AppHandle) -> std::sync::MutexGuard<'_, Daemon> {
    app.state::<Shared>().inner().0.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

#[tauri::command]
async fn daemon_info(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    daemon(&app).info()
}

#[tauri::command]
async fn daemon_restart(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    daemon(&app).restart()
}

#[tauri::command]
async fn daemon_alive(app: tauri::AppHandle) -> bool {
    daemon(&app).alive()
}

// Async like the rest: waiting for the daemon must never hold up the window.
#[tauri::command]
async fn daemon_log(app: tauri::AppHandle) -> String {
    daemon(&app).log()
}

#[tauri::command]
async fn daemon_open_log(app: tauri::AppHandle) -> Result<(), String> {
    let file = daemon(&app).log_file();
    std::process::Command::new("/usr/bin/open").arg("-t").arg(file).status().map_err(|error| error.to_string())?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(menubar::shortcut_plugin())
        // Before any window can send an event that reads it.
        .manage(menubar::MenuBar::default())
        .on_window_event(menubar::on_window_event)
        .setup(|app| {
            let binary = std::env::current_exe()?.with_file_name("tandemd");
            let data = match std::env::var_os("TANDEM_DATA") {
                Some(directory) => directory.into(),
                None => app.path().home_dir()?.join("Library/Application Support/Tandem"),
            };
            app.manage(Shared(Mutex::new(Daemon::new(binary, data))));
            // Starts while the window loads, so the first question finds it ready.
            let handle = app.handle().clone();
            std::thread::spawn(move || daemon(&handle).info());
            menubar::setup(app)?;
            notch::setup(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            daemon_info,
            daemon_restart,
            daemon_alive,
            daemon_log,
            daemon_open_log,
            menubar::menubar_tray,
            menubar::menubar_shortcut,
            menubar::menubar_hide,
            menubar::menubar_resize,
            menubar::menubar_open,
            notch::notch_show,
            notch::notch_hide
        ])
        .build(tauri::generate_context!())
        .expect("Tandem could not start")
        .run(|app, event| {
            // A click on the Dock icon brings back a window that was closed to the menu bar.
            if let tauri::RunEvent::Reopen { .. } = event {
                menubar::show_main(app);
            }
        });
}
