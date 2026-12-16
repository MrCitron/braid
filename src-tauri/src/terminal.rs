use std::path::Path;

use tokio::process::Command;

use crate::{error::{coded, coded_with}, settings::Settings};
use serde_json::json;

pub(crate) fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

fn applescript_str(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

async fn osascript(script: &str) -> Result<(), String> {
    let out = Command::new("osascript")
        .args(["-e", script])
        .output()
        .await
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "osascript: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    }
}

/// Opens an external terminal in `dir`. iTerm2 and Terminal.app also run `command`;
/// with a custom terminal only the directory is opened.
pub async fn open(settings: &Settings, dir: &Path, command: &str) -> Result<(), String> {
    let dir_str = dir.to_string_lossy();
    let shell_line = format!("cd {} && {command}", sh_quote(&dir_str));

    match settings.terminal.as_str() {
        "iterm2" => {
            osascript(&format!(
                "tell application \"iTerm\"\n\
                 activate\n\
                 set w to (create window with default profile)\n\
                 tell current session of w to write text {}\n\
                 end tell",
                applescript_str(&shell_line)
            ))
            .await
        }
        "terminal" => {
            osascript(&format!(
                "tell application \"Terminal\"\n\
                 activate\n\
                 do script {}\n\
                 end tell",
                applescript_str(&shell_line)
            ))
            .await
        }
        "custom" => {
            let path = settings
                .terminal_path
                .as_deref()
                .filter(|p| !p.is_empty())
                .ok_or_else(|| coded("errors.terminalNotConfigured"))?;
            if path.ends_with(".app") {
                let status = Command::new("open")
                    .args(["-a", path])
                    .arg(dir)
                    .status()
                    .await
                    .map_err(|e| format!("{path}: {e}"))?;
                if !status.success() {
                    return Err(format!("cannot open {path}"));
                }
            } else {
                // Spawned without waiting: the terminal stays open independently of the app.
                Command::new(path)
                    .current_dir(dir)
                    .spawn()
                    .map_err(|e| format!("{path}: {e}"))?;
            }
            Ok(())
        }
        other => Err(coded_with("errors.unknownTerminal", json!({ "terminal": other }))),
    }
}
