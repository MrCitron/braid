use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// Global application settings. Each project is described by its own `.braid` file.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// `iterm2`, `terminal` ou `custom`.
    #[serde(default = "default_terminal")]
    pub terminal: String,
    /// Path of the application or binary, for `custom`.
    #[serde(default)]
    pub terminal_path: Option<String>,
    /// `claude`, `opencode` or `custom`.
    #[serde(default = "default_harness")]
    pub harness: String,
    /// Command (or template containing `{prompt}`) for `custom`.
    #[serde(default)]
    pub harness_command: Option<String>,
    /// Directories of the known projects.
    #[serde(default)]
    pub project_dirs: Vec<String>,
    #[serde(default)]
    pub active_dir: Option<String>,
    /// UI language (`en`, `fr`...); `None` until the user picks one.
    #[serde(default)]
    pub language: Option<String>,
    /// Application ID of the GitLab OAuth application created by the user.
    #[serde(default)]
    pub oauth_client_id: Option<String>,
}

fn default_terminal() -> String {
    "iterm2".into()
}

fn default_harness() -> String {
    "claude".into()
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            terminal: default_terminal(),
            terminal_path: None,
            harness: default_harness(),
            harness_command: None,
            project_dirs: Vec::new(),
            active_dir: None,
            language: None,
            oauth_client_id: None,
        }
    }
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    file(app)
        .ok()
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let file = file(app)?;
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let raw = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    std::fs::write(file, raw).map_err(|e| e.to_string())
}

/// Adds the project to the known projects and makes it the active one.
pub fn register(app: &AppHandle, dir: &str) -> Result<(), String> {
    let mut settings = load(app);
    if !settings.project_dirs.iter().any(|d| d == dir) {
        settings.project_dirs.push(dir.to_string());
    }
    settings.active_dir = Some(dir.to_string());
    save(app, &settings)
}
