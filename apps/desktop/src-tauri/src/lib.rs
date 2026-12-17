//! The shell only starts the daemon and tells the UI where it listens. Everything else is in TypeScript.

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::OnceLock;

use tauri::Manager;

/// Kept for the life of the app: the daemon stops when the pipe to its stdin closes.
struct Daemon {
    child: Result<Child, String>,
    info: OnceLock<Result<serde_json::Value, String>>,
}

fn spawn() -> Result<Child, String> {
    let binary = std::env::current_exe().map_err(|error| error.to_string())?.with_file_name("tandemd");
    let mut command = Command::new(binary);
    // A released app must never accept another origin, whatever its environment says.
    command.env_remove("TANDEM_DEV_ORIGIN");
    #[cfg(debug_assertions)]
    command.env("TANDEM_DEV_ORIGIN", "http://localhost:1420");
    command
        .env("TANDEM_PARENT_PIPE", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())
}

/// Waits for the daemon's first line, after which its info file holds this launch's port and token.
fn read_info(app: &tauri::AppHandle, stdout: Option<std::process::ChildStdout>) -> Result<serde_json::Value, String> {
    let mut line = String::new();
    BufReader::new(stdout.ok_or("the daemon has no output")?)
        .read_line(&mut line)
        .map_err(|error| error.to_string())?;
    if !line.starts_with("tandemd listening") {
        return Err("the daemon stopped before it was ready".into());
    }
    let directory = match std::env::var_os("TANDEM_DATA") {
        Some(directory) => directory.into(),
        None => app.path().home_dir().map_err(|error| error.to_string())?.join("Library/Application Support/Tandem"),
    };
    let text = std::fs::read_to_string(directory.join("daemon.json")).map_err(|error| error.to_string())?;
    serde_json::from_str(&text).map_err(|error| error.to_string())
}

struct Output(std::sync::Mutex<Option<std::process::ChildStdout>>);

#[tauri::command]
async fn daemon_info(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let daemon = app.state::<Daemon>();
    if let Err(error) = &daemon.child {
        return Err(error.clone());
    }
    daemon
        .info
        .get_or_init(|| {
            let stdout = app.state::<Output>().0.lock().ok().and_then(|mut output| output.take());
            read_info(&app, stdout)
        })
        .clone()
}

pub fn run() {
    let mut child = spawn();
    let output = child.as_mut().ok().and_then(|child| child.stdout.take());
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Daemon { child, info: OnceLock::new() })
        .manage(Output(std::sync::Mutex::new(output)))
        .invoke_handler(tauri::generate_handler![daemon_info])
        .run(tauri::generate_context!())
        .expect("Tandem could not start");
}
