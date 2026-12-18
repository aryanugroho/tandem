//! Runs the daemon beside the window, and starts it again when it is gone.

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

pub struct Daemon {
    binary: PathBuf,
    data: PathBuf,
    child: Option<Child>,
    info: Option<Result<serde_json::Value, String>>,
}

impl Daemon {
    pub fn new(binary: PathBuf, data: PathBuf) -> Self {
        Daemon { binary, data, child: None, info: None }
    }

    pub fn log_file(&self) -> PathBuf {
        self.data.join("daemon.log")
    }

    /// Where the running daemon listens. Starts one when there is none, or the last one is gone.
    pub fn info(&mut self) -> Result<serde_json::Value, String> {
        let gone = self.child.as_mut().is_none_or(|child| !matches!(child.try_wait(), Ok(None)));
        match &self.info {
            Some(info) if !gone => info.clone(),
            _ => self.restart(),
        }
    }

    pub fn restart(&mut self) -> Result<serde_json::Value, String> {
        self.stop();
        let info = self.start();
        self.info = Some(info.clone());
        info
    }

    /// The last lines the daemon wrote on its error output.
    pub fn log(&self) -> String {
        let text = String::from_utf8_lossy(&std::fs::read(self.log_file()).unwrap_or_default()).into_owned();
        let lines: Vec<&str> = text.lines().collect();
        lines[lines.len().saturating_sub(40)..].join("\n")
    }

    /// Closing its stdin asks it to stop what it runs; only one that does not leave is killed.
    fn stop(&mut self) {
        let Some(mut child) = self.child.take() else { return };
        drop(child.stdin.take());
        let until = Instant::now() + Duration::from_secs(3);
        while matches!(child.try_wait(), Ok(None)) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = child.kill();
        let _ = child.wait();
    }

    fn start(&mut self) -> Result<serde_json::Value, String> {
        use std::os::unix::fs::OpenOptionsExt;
        std::fs::create_dir_all(&self.data).map_err(|error| error.to_string())?;
        let log = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(self.log_file())
            .map_err(|error| error.to_string())?;
        let mut command = Command::new(&self.binary);
        // A released app must never accept another origin, whatever its environment says.
        command.env_remove("TANDEM_DEV_ORIGIN");
        #[cfg(debug_assertions)]
        command.env("TANDEM_DEV_ORIGIN", "http://localhost:1420");
        let mut child = command
            .env("TANDEM_PARENT_PIPE", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(log)
            .spawn()
            .map_err(|error| error.to_string())?;
        let output = child.stdout.take();
        self.child = Some(child);
        read_info(output, &self.data)
    }
}

/// Waits for the daemon's first line, after which its info file holds this launch's port and token.
fn read_info(stdout: Option<std::process::ChildStdout>, data: &Path) -> Result<serde_json::Value, String> {
    let mut line = String::new();
    BufReader::new(stdout.ok_or("the daemon has no output")?)
        .read_line(&mut line)
        .map_err(|error| error.to_string())?;
    if !line.starts_with("tandemd listening") {
        return Err("the daemon stopped before it was ready".into());
    }
    let text = std::fs::read_to_string(data.join("daemon.json")).map_err(|error| error.to_string())?;
    serde_json::from_str(&text).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn starts_one_again_only_when_the_last_is_gone_and_keeps_what_it_said() {
        let data = std::env::temp_dir().join(format!("tandem-daemon-{}", std::process::id()));
        std::fs::create_dir_all(&data).unwrap();
        let binary = data.join("fake");
        // Counts its launches into the info file, and stays until its stdin closes.
        let script = format!(
            "#!/bin/sh\ncd '{}'\necho started >> launches\necho \"{{\\\"port\\\": $(grep -c . launches)}}\" > daemon.json\necho oops >&2\necho tandemd listening\nread _\n",
            data.display()
        );
        std::fs::write(&binary, script).unwrap();
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o700)).unwrap();
        let mut daemon = Daemon::new(binary, data.clone());

        assert_eq!(daemon.info().unwrap()["port"], 1);
        assert_eq!(daemon.info().unwrap()["port"], 1);
        assert_eq!(daemon.log(), "oops");
        daemon.child.as_mut().unwrap().kill().unwrap();
        daemon.child.as_mut().unwrap().wait().unwrap();
        assert_eq!(daemon.info().unwrap()["port"], 2);
        assert_eq!(daemon.restart().unwrap()["port"], 3);

        daemon.stop();
        daemon.binary = data.join("missing");
        assert!(daemon.info().is_err());
        std::fs::remove_dir_all(data).unwrap();
    }
}
