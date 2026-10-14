use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::{
    config::GITLAB_URL,
    error::{coded, coded_with},
    workspace::git,
};

pub const FILE_EXT: &str = "braid";

/// Content of the `<name>.braid` file, stored at the root of the project working directory.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectConfig {
    pub name: String,
    /// Full path of the GitLab group, e.g. `my-org/my-group`.
    pub group_path: String,
    /// Paths (relative to the group) of the repos to clone.
    #[serde(default)]
    pub repos: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub dir: String,
    #[serde(flatten)]
    pub config: ProjectConfig,
    /// The directory or the project file cannot be found.
    pub missing: bool,
}

pub fn slugify(title: &str) -> String {
    const MAX_LEN: usize = 40;
    let mut slug = String::new();
    for c in title.chars().flat_map(char::to_lowercase) {
        let c = match c {
            'à' | 'â' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'î' | 'ï' => 'i',
            'ô' | 'ö' => 'o',
            'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            c => c,
        };
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    slug.truncate(MAX_LEN);
    let slug = slug.trim_end_matches('-');
    if slug.is_empty() { "epic".into() } else { slug.into() }
}

/// Accepts a group path, or a group URL pasted from the browser.
pub fn normalize_group(raw: &str) -> String {
    raw.trim()
        .trim_start_matches(GITLAB_URL)
        .trim_matches('/')
        .trim_start_matches("groups/")
        .trim_end_matches("/-/epics")
        .trim_matches('/')
        .to_string()
}

fn is_project_file(path: &Path) -> bool {
    path.extension().is_some_and(|e| e == FILE_EXT)
}

fn find_file(dir: &Path) -> Option<PathBuf> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && is_project_file(p))
        .collect();
    files.sort();
    files.into_iter().next()
}

pub fn load(dir: &Path) -> Result<ProjectConfig, String> {
    let file = find_file(dir)
        .ok_or_else(|| {
            coded_with(
                "errors.noProjectFile",
                json!({ "ext": FILE_EXT, "dir": dir.display().to_string() }),
            )
        })?;
    let raw = std::fs::read_to_string(&file).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| format!("{}: {e}", file.display()))
}

/// Loads the project of a directory, or a "missing" project so that the UI can report it.
pub fn read(dir: &str) -> Project {
    match load(Path::new(dir)) {
        Ok(config) => Project {
            dir: dir.to_string(),
            config,
            missing: false,
        },
        Err(_) => Project {
            dir: dir.to_string(),
            config: ProjectConfig {
                name: Path::new(dir)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| dir.to_string()),
                group_path: String::new(),
                repos: Vec::new(),
            },
            missing: true,
        },
    }
}

fn validate(config: &mut ProjectConfig) -> Result<(), String> {
    config.name = config.name.trim().to_string();
    config.group_path = normalize_group(&config.group_path);
    if config.name.is_empty() {
        return Err(coded("errors.nameRequired"));
    }
    if config.group_path.is_empty() {
        return Err(coded("errors.groupRequired"));
    }
    config.repos.sort();
    config.repos.dedup();
    Ok(())
}

/// Writes `<name slug>.braid` and removes the old file if the name changed.
fn write(dir: &Path, config: &ProjectConfig) -> Result<(), String> {
    let previous = find_file(dir);
    let target = dir.join(format!("{}.{FILE_EXT}", slugify(&config.name)));
    let raw = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    std::fs::write(&target, raw).map_err(|e| e.to_string())?;
    if let Some(old) = previous.filter(|old| *old != target) {
        let _ = std::fs::remove_file(old);
    }
    Ok(())
}

pub fn create(dir: &Path, mut config: ProjectConfig) -> Result<(), String> {
    validate(&mut config)?;
    std::fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    if find_file(dir).is_some() {
        return Err(coded("errors.projectExists"));
    }
    write(dir, &config)
}

fn has_clones(dir: &Path) -> bool {
    std::fs::read_dir(dir.join("repos")).is_ok_and(|mut d| d.next().is_some())
}

pub fn update(dir: &Path, mut config: ProjectConfig) -> Result<(), String> {
    validate(&mut config)?;
    let current = load(dir)?;
    if current.group_path != config.group_path && has_clones(dir) {
        return Err(coded("errors.groupLocked"));
    }
    write(dir, &config)
}

pub fn find_repos(dir: &Path, out: &mut Vec<PathBuf>) {
    if dir.join(".git").exists() {
        out.push(dir.to_path_buf());
        return;
    }
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if entry.path().is_dir() {
            find_repos(&entry.path(), out);
        }
    }
}

/// After a move, git still holds absolute paths: `git worktree repair` rewrites them.
async fn repair_worktrees(dir: &Path) -> Result<(), String> {
    let repos_dir = dir.join("repos");
    let tasks_dir = dir.join("tasks");
    let mut repos = Vec::new();
    find_repos(&repos_dir, &mut repos);

    let mut errors = Vec::new();
    for repo in repos {
        let Ok(rel) = repo.strip_prefix(&repos_dir) else {
            continue;
        };
        let worktrees: Vec<String> = std::fs::read_dir(&tasks_dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|task| task.path().join(rel))
            .filter(|p| p.exists())
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        if worktrees.is_empty() {
            continue;
        }
        let mut args = vec!["worktree", "repair"];
        args.extend(worktrees.iter().map(String::as_str));
        if let Err(e) = git(&repo, &args).await {
            errors.push(format!("{}: {e}", rel.display()));
        }
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(coded_with(
            "errors.worktreeRepairFailed",
            json!({ "details": errors.join("; ") }),
        ))
    }
}

/// Moves the whole working directory, then repairs the worktrees.
pub async fn move_dir(old: &Path, new: &Path) -> Result<(), String> {
    if !old.exists() {
        return Err(coded_with(
            "errors.pathMissing",
            json!({ "path": old.display().to_string() }),
        ));
    }
    if new.starts_with(old) {
        return Err(coded("errors.destinationInsideSource"));
    }
    if new.exists() {
        let empty = std::fs::read_dir(new).is_ok_and(|mut d| d.next().is_none());
        if !empty {
            return Err(coded_with(
                "errors.destinationNotEmpty",
                json!({ "path": new.display().to_string() }),
            ));
        }
        std::fs::remove_dir(new).map_err(|e| e.to_string())?;
    }
    if let Some(parent) = new.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if std::fs::rename(old, new).is_err() {
        // Different volumes: `mv` copies then deletes.
        let status = tokio::process::Command::new("mv")
            .arg(old)
            .arg(new)
            .status()
            .await
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("move failed".into());
        }
    }
    repair_worktrees(new).await
}
