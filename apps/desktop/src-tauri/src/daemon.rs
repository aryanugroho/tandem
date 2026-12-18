//! Runs the daemon beside the window, and starts it again when it is gone.

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::time::{Duration, Instant};

pub struct Daemon {
    binary: PathBuf,
    data: PathBuf,
    child: Option<Child>,
    info: Option<Result<serde_json::Value, String>>,
    /// How long a new one has to say it is ready.
    patience: Duration,
}

impl Daemon {
    pub fn new(binary: PathBuf, data: PathBuf) -> Self {
        Daemon { binary, data, child: None, info: None, patience: Duration::from_secs(20) }
    }

    pub fn log_file(&self) -> PathBuf {
        self.data.join("daemon.log")
    }

    /// Where the running daemon listens. Starts one when there is none, or the last one is gone.
    pub fn info(&mut self) -> Result<serde_json::Value, String> {
        let gone = !self.alive();
        match &self.info {
            Some(info) if !gone => info.clone(),
            _ => self.restart(),
        }
    }

    /// Still running, whether or not it answers.
    pub fn alive(&mut self) -> bool {
        self.child.as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None)))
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
        let info = read_info(output, &self.data, self.patience);
        if info.is_err() {
            // One that is stuck starting would otherwise stay, holding the database.
            self.stop();
        }
        info
    }
}

/// Waits for the daemon's first line, after which its info file holds this launch's port and token.
fn read_info(stdout: Option<ChildStdout>, data: &Path, patience: Duration) -> Result<serde_json::Value, String> {
    let stdout = stdout.ok_or("the daemon has no output")?;
    let (said, heard) = std::sync::mpsc::channel();
    // Ends by itself: a daemon that is stopped closes its output.
    std::thread::spawn(move || {
        let mut line = String::new();
        let read = BufReader::new(stdout).read_line(&mut line).map(|_| line);
        let _ = said.send(read);
    });
    let line = heard
        .recv_timeout(patience)
        .map_err(|_| "the daemon did not become ready in time")?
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

        assert!(daemon.alive());
        daemon.stop();
        assert!(!daemon.alive());
        // One that never says it is ready is given up on and stopped.
        std::fs::write(data.join("silent"), "#!/bin/sh\nread _\n").unwrap();
        std::fs::set_permissions(data.join("silent"), std::fs::Permissions::from_mode(0o700)).unwrap();
        daemon.binary = data.join("silent");
        daemon.patience = Duration::from_millis(200);
        assert_eq!(daemon.info().unwrap_err(), "the daemon did not become ready in time");
        assert!(!daemon.alive());
        daemon.binary = data.join("missing");
        assert!(daemon.info().is_err());
        std::fs::remove_dir_all(data).unwrap();
    }
}
