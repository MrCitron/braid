use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::json;

use crate::{
    error::{coded, coded_with},
    project::find_repos,
    workspace::{Blocker, BlockerKind, find_task_dir, git},
};

const ARCHIVE_DIR: &str = "archived";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInfo {
    pub iid: String,
    pub archived: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupInfo {
    /// Name of the task directory, identical to the branch name.
    pub task: String,
    pub repos: Vec<String>,
    /// Unsaved work that prevents the cleanup.
    pub blockers: Vec<Blocker>,
}

fn tasks_dir(workspace: &Path) -> PathBuf {
    workspace.join("tasks")
}

fn archive_dir(workspace: &Path) -> PathBuf {
    tasks_dir(workspace).join(ARCHIVE_DIR)
}

fn iid_of(dir_name: &str) -> Option<&str> {
    let (iid, _) = dir_name.split_once('-')?;
    (!iid.is_empty() && iid.chars().all(|c| c.is_ascii_digit())).then_some(iid)
}

/// Local tasks (active ones in `tasks/`, archived ones in `tasks/archived/`).
pub fn list(workspace: &Path) -> Vec<TaskInfo> {
    let mut tasks = Vec::new();
    for (dir, archived) in [
        (tasks_dir(workspace), false),
        (archive_dir(workspace), true),
    ] {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if let Some(iid) = iid_of(&name).filter(|_| entry.path().is_dir()) {
                tasks.push(TaskInfo {
                    iid: iid.to_string(),
                    archived,
                });
            }
        }
    }
    tasks
}

/// Branch name of the task (identical to its directory name), active or archived.
pub fn branch(workspace: &Path, iid: &str) -> Option<String> {
    find_task_dir(&tasks_dir(workspace), iid)
        .or_else(|| find_task_dir(&archive_dir(workspace), iid))
        .map(|dir| task_name(&dir))
}

pub fn exists(workspace: &Path, iid: &str) -> bool {
    find_task_dir(&tasks_dir(workspace), iid).is_some()
        || find_task_dir(&archive_dir(workspace), iid).is_some()
}

/// Worktrees of a task: (clone, worktree, repo path relative to the group).
fn worktrees(workspace: &Path, task_dir: &Path) -> Vec<(PathBuf, PathBuf, String)> {
    let repos_dir = workspace.join("repos");
    let mut repos = Vec::new();
    find_repos(&repos_dir, &mut repos);
    repos
        .into_iter()
        .filter_map(|repo| {
            let rel = repo.strip_prefix(&repos_dir).ok()?.to_path_buf();
            let worktree = task_dir.join(&rel);
            worktree
                .exists()
                .then(|| (repo, worktree, rel.to_string_lossy().into_owned()))
        })
        .collect()
}

/// After the task moved, git still holds the old paths: `worktree repair` rewrites them.
async fn repair(workspace: &Path, task_dir: &Path) -> Result<(), String> {
    for (repo, worktree, _) in worktrees(workspace, task_dir) {
        git(&repo, &["worktree", "repair", &worktree.to_string_lossy()]).await?;
    }
    Ok(())
}

async fn relocate(workspace: &Path, from: PathBuf, to_dir: PathBuf) -> Result<(), String> {
    let name = from.file_name().ok_or("invalid path")?;
    let dest = to_dir.join(name);
    if dest.exists() {
        return Err(coded_with(
            "errors.alreadyExists",
            json!({ "path": dest.display().to_string() }),
        ));
    }
    std::fs::create_dir_all(&to_dir).map_err(|e| e.to_string())?;
    std::fs::rename(&from, &dest).map_err(|e| e.to_string())?;
    repair(workspace, &dest).await
}

/// `tasks/<task>` -> `tasks/archived/<task>`.
pub async fn archive(workspace: &Path, iid: &str) -> Result<(), String> {
    let task = find_task_dir(&tasks_dir(workspace), iid)
        .ok_or_else(|| coded("errors.noActiveTask"))?;
    relocate(workspace, task, archive_dir(workspace)).await
}

/// `tasks/archived/<task>` -> `tasks/<task>`.
pub async fn restore(workspace: &Path, iid: &str) -> Result<(), String> {
    let task = find_task_dir(&archive_dir(workspace), iid)
        .ok_or_else(|| coded("errors.noArchivedTask"))?;
    relocate(workspace, task, tasks_dir(workspace)).await
}

fn task_name(task_dir: &Path) -> String {
    task_dir
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// What cleaning the archived task would delete, and what prevents it.
pub async fn inspect_cleanup(workspace: &Path, iid: &str) -> Result<CleanupInfo, String> {
    let task_dir = find_task_dir(&archive_dir(workspace), iid)
        .ok_or_else(|| coded("errors.noArchivedTask"))?;
    let branch = task_name(&task_dir);
    let branch_ref = format!("refs/heads/{branch}");

    let mut repos = Vec::new();
    let mut blockers = Vec::new();
    for (repo, worktree, rel) in worktrees(workspace, &task_dir) {
        repos.push(rel.clone());
        match git(&worktree, &["status", "--porcelain"]).await {
            Ok(status) if !status.is_empty() => blockers.push(Blocker {
                repo: rel.clone(),
                kind: BlockerKind::Uncommitted,
                detail: Some(worktree.to_string_lossy().into_owned()),
            }),
            Ok(_) => {}
            Err(e) => blockers.push(Blocker {
                repo: rel.clone(),
                kind: BlockerKind::CheckFailed,
                detail: Some(e),
            }),
        }
        if git(&repo, &["rev-parse", "--verify", "--quiet", &branch_ref])
            .await
            .is_ok()
        {
            match git(
                &repo,
                &["log", &branch, "--not", "--remotes", "-n", "1", "--oneline"],
            )
            .await
            {
                Ok(log) if !log.is_empty() => blockers.push(Blocker {
                    repo: rel.clone(),
                    kind: BlockerKind::Unpushed,
                    detail: Some(branch.clone()),
                }),
                Ok(_) => {}
                Err(e) => blockers.push(Blocker {
                    repo: rel.clone(),
                    kind: BlockerKind::CheckFailed,
                    detail: Some(e),
                }),
            }
        }
    }
    Ok(CleanupInfo {
        task: branch,
        repos,
        blockers,
    })
}

/// Deletes the worktrees, the local branches and the directory of the archived task.
pub async fn clean(workspace: &Path, iid: &str) -> Result<(), String> {
    let info = inspect_cleanup(workspace, iid).await?;
    if !info.blockers.is_empty() {
        return Err(coded("errors.cleanupRefused"));
    }
    let task_dir = find_task_dir(&archive_dir(workspace), iid)
        .ok_or_else(|| coded("errors.noArchivedTask"))?;
    let branch_ref = format!("refs/heads/{}", info.task);

    for (repo, worktree, _) in worktrees(workspace, &task_dir) {
        git(
            &repo,
            &["worktree", "remove", "--force", &worktree.to_string_lossy()],
        )
        .await?;
        if git(&repo, &["rev-parse", "--verify", "--quiet", &branch_ref])
            .await
            .is_ok()
        {
            git(&repo, &["branch", "-D", &info.task]).await?;
        }
    }
    std::fs::remove_dir_all(&task_dir).map_err(|e| e.to_string())
}
