mod auth;
mod config;
mod error;
mod gitlab;
mod project;
mod settings;
mod tasks;
mod terminal;
mod workspace;

use std::path::{Path, PathBuf};

use error::{coded, coded_with};
use gitlab::{Epic, MergeRequest, User};
use project::{Project, ProjectConfig};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter};
use tasks::{CleanupInfo, TaskInfo};
use workspace::{LocalRepoInfo, OpenReport, RepoReport};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppState {
    terminal: String,
    terminal_path: Option<String>,
    harness: String,
    harness_command: Option<String>,
    /// UI language chosen by the user (`None` until they pick one).
    language: Option<String>,
    /// Application ID of the user's GitLab OAuth application (`None` until configured).
    oauth_client_id: Option<String>,
    /// Redirect URI and scopes to give when creating the GitLab application.
    oauth_redirect_uri: String,
    oauth_scopes: String,
    active_dir: Option<String>,
    projects: Vec<Project>,
}

fn state(app: &AppHandle) -> AppState {
    let settings = settings::load(app);
    AppState {
        projects: settings.project_dirs.iter().map(|d| project::read(d)).collect(),
        terminal: settings.terminal,
        terminal_path: settings.terminal_path,
        harness: settings.harness,
        harness_command: settings.harness_command,
        language: settings.language,
        oauth_client_id: settings.oauth_client_id,
        oauth_redirect_uri: config::redirect_uri(),
        oauth_scopes: config::OAUTH_SCOPES.to_string(),
        active_dir: settings.active_dir,
    }
}

fn dir_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn project_config(dir: &str) -> Result<ProjectConfig, String> {
    project::load(Path::new(dir))
}

#[tauri::command]
async fn login(app: AppHandle) -> Result<User, String> {
    auth::login(&app).await?;
    gitlab::current_user().await
}

#[tauri::command]
fn logout() -> Result<(), String> {
    auth::logout()
}

/// The signed-in user, or `None` when there is no valid session.
#[tauri::command]
async fn current_user() -> Option<User> {
    gitlab::current_user().await.ok()
}

#[tauri::command]
fn get_state(app: AppHandle) -> AppState {
    state(&app)
}

#[tauri::command]
fn set_preferences(
    app: AppHandle,
    terminal: String,
    terminal_path: Option<String>,
    harness: String,
    harness_command: Option<String>,
    language: Option<String>,
) -> Result<AppState, String> {
    if !["claude", "opencode", "custom"].contains(&harness.as_str()) {
        return Err(coded_with(
            "errors.unknownHarness",
            json!({ "harness": harness }),
        ));
    }
    let harness_command = harness_command
        .map(|cmd| cmd.trim().to_string())
        .filter(|cmd| !cmd.is_empty());
    let mut settings = settings::load(&app);
    settings.terminal = terminal;
    settings.terminal_path = terminal_path;
    settings.harness = harness;
    settings.harness_command = harness_command;
    settings.language = language;
    settings::save(&app, &settings)?;
    Ok(state(&app))
}

/// Sets the application ID of the GitLab OAuth application (`None` or blank clears it).
#[tauri::command]
fn set_oauth_client_id(app: AppHandle, client_id: Option<String>) -> Result<AppState, String> {
    let client_id = client_id
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty());
    if client_id.as_deref().is_some_and(|id| id.contains(char::is_whitespace)) {
        return Err(coded("errors.clientIdInvalid"));
    }
    let mut settings = settings::load(&app);
    settings.oauth_client_id = client_id;
    settings::save(&app, &settings)?;
    Ok(state(&app))
}

#[tauri::command]
fn create_project(
    app: AppHandle,
    dir: String,
    name: String,
    group_path: String,
    repos: Vec<String>,
) -> Result<AppState, String> {
    let config = ProjectConfig {
        name,
        group_path,
        repos,
    };
    project::create(Path::new(&dir), config)?;
    settings::register(&app, &dir)?;
    Ok(state(&app))
}

/// Opens a project from its `.braid` file or its directory, and makes it the active one.
fn open_project_path(app: &AppHandle, path: &Path) -> Result<(), String> {
    let dir = if path.is_dir() {
        path
    } else {
        path.parent().ok_or("invalid path")?
    };
    project::load(dir)?;
    settings::register(app, &dir_string(dir))
}

#[tauri::command]
fn open_project(app: AppHandle, path: String) -> Result<AppState, String> {
    open_project_path(&app, Path::new(&path))?;
    Ok(state(&app))
}

#[tauri::command]
fn set_active_project(app: AppHandle, dir: String) -> Result<AppState, String> {
    let mut settings = settings::load(&app);
    settings.active_dir = Some(dir);
    settings::save(&app, &settings)?;
    Ok(state(&app))
}

#[tauri::command]
fn update_project(
    app: AppHandle,
    dir: String,
    name: String,
    group_path: String,
    repos: Vec<String>,
) -> Result<AppState, String> {
    let config = ProjectConfig {
        name,
        group_path,
        repos,
    };
    project::update(Path::new(&dir), config)?;
    Ok(state(&app))
}

/// Moves a project's working directory. If the old directory is gone, the project is simply
/// relinked to `new_dir` (which must already contain its project file).
#[tauri::command]
async fn move_project(app: AppHandle, dir: String, new_dir: String) -> Result<AppState, String> {
    if Path::new(&dir).exists() {
        project::move_dir(Path::new(&dir), Path::new(&new_dir)).await?;
    } else {
        project::load(Path::new(&new_dir))?;
    }
    let mut settings = settings::load(&app);
    for d in settings.project_dirs.iter_mut().filter(|d| **d == dir) {
        *d = new_dir.clone();
    }
    if settings.active_dir.as_deref() == Some(dir.as_str()) {
        settings.active_dir = Some(new_dir);
    }
    settings::save(&app, &settings)?;
    Ok(state(&app))
}

/// Removes the project from the list without touching its files.
#[tauri::command]
fn remove_project(app: AppHandle, dir: String) -> Result<AppState, String> {
    let mut settings = settings::load(&app);
    settings.project_dirs.retain(|d| *d != dir);
    if settings.active_dir.as_deref() == Some(dir.as_str()) {
        settings.active_dir = settings.project_dirs.first().cloned();
    }
    settings::save(&app, &settings)?;
    Ok(state(&app))
}

/// Paths (relative to the group) of the non-archived repos, for the selection list.
#[tauri::command]
async fn list_group_repos(group_path: String) -> Result<Vec<String>, String> {
    let mut repos: Vec<String> = gitlab::list_projects(&project::normalize_group(&group_path))
        .await?
        .into_iter()
        .map(|p| p.rel_path)
        .collect();
    repos.sort();
    Ok(repos)
}

/// Local state of deselected repos (linked worktrees, unsaved work).
#[tauri::command]
async fn inspect_local_repos(dir: String, repos: Vec<String>) -> Vec<LocalRepoInfo> {
    workspace::inspect_local_repos(Path::new(&dir), &repos).await
}

#[tauri::command]
async fn remove_local_repos(dir: String, repos: Vec<String>) -> Vec<RepoReport> {
    workspace::remove_local_repos(Path::new(&dir), &repos).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EpicKey {
    iid: String,
    group_path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EpicMergeRequests {
    iid: String,
    merge_requests: Vec<MergeRequest>,
    error: Option<String>,
}

/// Merge requests linked to the given Epics, queried four at a time.
#[tauri::command]
async fn list_merge_requests(
    dir: String,
    epics: Vec<EpicKey>,
) -> Result<Vec<EpicMergeRequests>, String> {
    let project_group = project_config(&dir)?.group_path;
    let semaphore = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
    let mut set = tokio::task::JoinSet::new();
    for epic in epics {
        let semaphore = semaphore.clone();
        let project_group = project_group.clone();
        let branch = tasks::branch(Path::new(&dir), &epic.iid);
        set.spawn(async move {
            let _permit = semaphore.acquire_owned().await;
            let result = gitlab::list_merge_requests(
                &project_group,
                &epic.group_path,
                &epic.iid,
                branch.as_deref(),
            )
            .await;
            match result {
                Ok(merge_requests) => EpicMergeRequests {
                    iid: epic.iid,
                    merge_requests,
                    error: None,
                },
                Err(error) => EpicMergeRequests {
                    iid: epic.iid,
                    merge_requests: Vec::new(),
                    error: Some(error),
                },
            }
        });
    }
    let mut results = Vec::new();
    while let Some(joined) = set.join_next().await {
        results.push(joined.map_err(|e| e.to_string())?);
    }
    Ok(results)
}

#[tauri::command]
fn list_tasks(dir: String) -> Vec<TaskInfo> {
    tasks::list(Path::new(&dir))
}

/// Sets an Epic status (`backlog`, `in-progress`, `testing`, `done`).
/// An Epic that has a local task cannot go back to the backlog.
#[tauri::command]
async fn set_epic_status(
    dir: String,
    epic_group_path: String,
    iid: String,
    status: String,
) -> Result<Vec<String>, String> {
    if !["backlog", "in-progress", "testing", "done"].contains(&status.as_str()) {
        return Err(coded_with("errors.unknownStatus", json!({ "status": status })));
    }
    if status == "backlog" && tasks::exists(Path::new(&dir), &iid) {
        return Err(coded("errors.backlogWithTask"));
    }
    let config = project_config(&dir)?;
    let label = (status != "backlog").then_some(status.as_str());
    gitlab::set_epic_status(&config.group_path, &epic_group_path, &iid, label).await
}

#[tauri::command]
async fn archive_task(dir: String, iid: String) -> Result<(), String> {
    tasks::archive(Path::new(&dir), &iid).await
}

#[tauri::command]
async fn restore_task(dir: String, iid: String) -> Result<(), String> {
    tasks::restore(Path::new(&dir), &iid).await
}

#[tauri::command]
async fn inspect_task_cleanup(dir: String, iid: String) -> Result<CleanupInfo, String> {
    tasks::inspect_cleanup(Path::new(&dir), &iid).await
}

#[tauri::command]
async fn clean_task(dir: String, iid: String) -> Result<(), String> {
    tasks::clean(Path::new(&dir), &iid).await
}

#[tauri::command]
async fn list_epics(dir: String) -> Result<Vec<Epic>, String> {
    gitlab::list_epics(&project_config(&dir)?.group_path).await
}

#[tauri::command]
async fn sync_repos(app: AppHandle, dir: String) -> Result<Vec<RepoReport>, String> {
    let config = project_config(&dir)?;
    workspace::sync_repos(&app, &config.group_path, &config.repos, Path::new(&dir)).await
}

#[tauri::command]
async fn open_epic(app: AppHandle, dir: String, epic: Epic) -> Result<OpenReport, String> {
    let config = project_config(&dir)?;
    let settings = settings::load(&app);
    workspace::open_epic(&app, &settings, &config, Path::new(&dir), &epic).await
}

/// Opens the projects given as arguments or by double-clicking a `.braid` file.
fn open_projects(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    for path in paths {
        let is_project_file = path.extension().is_some_and(|e| e == project::FILE_EXT);
        if !is_project_file && !path.is_dir() {
            continue;
        }
        match open_project_path(app, &path) {
            Ok(()) => {
                let _ = app.emit("project-opened", ());
            }
            Err(e) => eprintln!("opening {}: {e}", path.display()),
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            open_projects(app.handle(), std::env::args().skip(1).map(PathBuf::from));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            login,
            logout,
            current_user,
            get_state,
            set_preferences,
            set_oauth_client_id,
            create_project,
            open_project,
            set_active_project,
            update_project,
            move_project,
            remove_project,
            list_group_repos,
            inspect_local_repos,
            remove_local_repos,
            list_tasks,
            list_merge_requests,
            set_epic_status,
            archive_task,
            restore_task,
            inspect_task_cleanup,
            clean_task,
            list_epics,
            sync_repos,
            open_epic
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app, event| {
        // macOS: double-click on a .braid file.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            open_projects(
                app,
                urls.into_iter().filter_map(|u| u.to_file_path().ok()),
            );
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}
