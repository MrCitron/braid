use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter};
use tokio::{process::Command, sync::Semaphore, task::JoinSet};

use crate::{
    error::{coded, coded_with},
    gitlab::{self, Epic, Project},
    project::{ProjectConfig, slugify},
    settings::Settings,
    terminal,
};

const SYNC_CONCURRENCY: usize = 4;

#[derive(Serialize, Clone)]
pub struct RepoReport {
    pub repo: String,
    pub error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenReport {
    pub task_dir: String,
    /// Repos for which a worktree was created.
    pub created: Vec<String>,
    /// Repos left out (clone failed, empty repo...), with the reason.
    pub skipped: Vec<RepoReport>,
}

#[derive(Serialize, Clone)]
struct SyncProgress {
    done: usize,
    total: usize,
    repo: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub enum BlockerKind {
    /// Uncommitted changes (`detail` is the directory that has them).
    Uncommitted,
    /// Local commits that exist on no remote.
    Unpushed,
    /// The check itself failed (`detail` is the git error).
    CheckFailed,
}

/// Unsaved work that prevents deleting a clone or a task.
#[derive(Serialize, Clone)]
pub struct Blocker {
    pub repo: String,
    pub kind: BlockerKind,
    pub detail: Option<String>,
}

pub async fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .await
        .map_err(|e| format!("git: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(format!(
            "git {}: {}",
            args.join(" "),
            String::from_utf8_lossy(&out.stderr).trim()
        ))
    }
}

/// Clones the missing repos and fetches the others.
async fn sync(
    app: &AppHandle,
    group: &str,
    repos: &[String],
    workspace: &Path,
) -> Result<(Vec<Project>, Vec<RepoReport>), String> {
    let projects: Vec<Project> = gitlab::list_projects(group)
        .await?
        .into_iter()
        .filter(|p| repos.contains(&p.rel_path))
        .collect();
    if projects.is_empty() {
        return Err(coded("errors.noReposSelected"));
    }
    let repos_dir = workspace.join("repos");
    tokio::fs::create_dir_all(&repos_dir)
        .await
        .map_err(|e| e.to_string())?;

    let total = projects.len();
    let semaphore = Arc::new(Semaphore::new(SYNC_CONCURRENCY));
    let mut tasks = JoinSet::new();
    for project in projects.clone() {
        let semaphore = semaphore.clone();
        let repos_dir = repos_dir.clone();
        tasks.spawn(async move {
            let _permit = semaphore.acquire_owned().await;
            let repo = project.rel_path.clone();
            let dest = repos_dir.join(&repo);
            let result = if dest.join(".git").exists() {
                git(&dest, &["fetch", "--prune", "origin"]).await
            } else {
                match dest.parent() {
                    Some(parent) => match tokio::fs::create_dir_all(parent).await {
                        Ok(()) => {
                            git(&repos_dir, &["clone", &project.ssh_url, &dest.to_string_lossy()])
                                .await
                        }
                        Err(e) => Err(e.to_string()),
                    },
                    None => Err("invalid path".into()),
                }
            };
            RepoReport {
                repo,
                error: result.err(),
            }
        });
    }

    let mut reports = Vec::with_capacity(total);
    while let Some(joined) = tasks.join_next().await {
        let report = joined.map_err(|e| e.to_string())?;
        let _ = app.emit(
            "sync-progress",
            SyncProgress {
                done: reports.len() + 1,
                total,
                repo: report.repo.clone(),
            },
        );
        reports.push(report);
    }
    reports.sort_by(|a, b| a.repo.cmp(&b.repo));
    Ok((projects, reports))
}

pub async fn sync_repos(
    app: &AppHandle,
    group: &str,
    repos: &[String],
    workspace: &Path,
) -> Result<Vec<RepoReport>, String> {
    sync(app, group, repos, workspace).await.map(|(_, reports)| reports)
}

/// Existing task directory of an Epic (`<iid>-*`), if it was already created.
pub fn find_task_dir(tasks_dir: &Path, iid: &str) -> Option<PathBuf> {
    let prefix = format!("{iid}-");
    std::fs::read_dir(tasks_dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .find(|p| {
            p.is_dir()
                && p.file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with(&prefix))
        })
}

async fn create_worktree(repo_dir: &Path, dest: &Path, branch: &str) -> Result<(), String> {
    let remote_head = git(repo_dir, &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
        .await
        .map_err(|_| coded("errors.defaultBranchNotFound"))?;
    let dest = dest.to_string_lossy();
    let branch_ref = format!("refs/heads/{branch}");
    if git(repo_dir, &["rev-parse", "--verify", "--quiet", &branch_ref])
        .await
        .is_ok()
    {
        git(repo_dir, &["worktree", "add", &dest, branch]).await?;
    } else {
        git(
            repo_dir,
            &["worktree", "add", "--no-track", "-b", branch, &dest, &remote_head],
        )
        .await?;
    }
    Ok(())
}

// CONTEXT.md, CLAUDE.md and AGENTS.md are read by the agent, not by the user: they are always in English.
fn context_md(epic: &Epic, branch: &str, repos: &[String]) -> String {
    let reference = format!("{}&{}", epic.group_path, epic.iid);
    let repo_list: String = repos.iter().map(|r| format!("- `{r}`\n")).collect();
    let description = if epic.description.trim().is_empty() {
        "(no description)"
    } else {
        epic.description.trim()
    };
    format!(
        "# Epic {reference}: {title}\n\n\
         - Link: {url}\n\
         - GitLab reference: `{reference}`\n\
         - Branch (the same in every repo): `{branch}`\n\n\
         ## Description\n\n{description}\n\n\
         ## Available repos (one worktree each)\n\n{repo_list}",
        title = epic.title,
        url = epic.web_url,
    )
}

fn instructions_md(group: &str) -> String {
    format!(
        "# Epic workspace\n\n\
         This directory holds one git worktree per repo of the `{group}` group, all on the same branch.\n\
         The Epic itself is described in `CONTEXT.md`.\n\n\
         ## Rules\n\n\
         - Only change the repos that the Epic really concerns; leave the others untouched.\n\
         - Never remove a worktree and never switch branches.\n\
         - Commit in every repo you changed, with clear messages.\n\n\
         ## End of task: open the merge requests\n\n\
         For every changed repo, push the branch and create the MR with GitLab push options:\n\n\
         ```\n\
         git push -u origin <branch> -o merge_request.create -o merge_request.title=\"<title>\" -o merge_request.description=\"<description>\"\n\
         ```\n\n\
         Every MR description must contain the Epic reference (see `CONTEXT.md`, for example `{group}&12`) \
         so that GitLab links the MR to the Epic.\n\
         Finish by listing the MRs you created with their URLs.\n"
    )
}

fn harness_command(settings: &Settings, is_new: bool) -> Result<String, String> {
    let instructions_file = match settings.harness.as_str() {
        "claude" => "CLAUDE.md",
        _ => "AGENTS.md",
    };
    let prompt = format!(
        "Read CONTEXT.md and {instructions_file}, then help me work on this Epic."
    );
    let quoted_prompt = terminal::sh_quote(&prompt);
    match settings.harness.as_str() {
        "claude" => Ok(if is_new {
            format!("claude {quoted_prompt}")
        } else {
            format!("claude --continue || claude {quoted_prompt}")
        }),
        "opencode" => Ok(if is_new {
            format!("opencode --standalone --prompt {quoted_prompt}")
        } else {
            format!(
                "if opencode --standalone session list --format json -n 500 2>/dev/null | grep -Fq \"\\\"directory\\\": \\\"$(pwd -P)\\\"\"; then opencode --standalone --continue; else opencode --standalone --prompt {quoted_prompt}; fi"
            )
        }),
        "custom" => {
            let cmd = settings
                .harness_command
                .as_deref()
                .map(str::trim)
                .filter(|c| !c.is_empty())
                .ok_or_else(|| coded("errors.harnessNotConfigured"))?;
            if cmd.contains("{prompt}") {
                Ok(cmd.replace("{prompt}", &quoted_prompt))
            } else {
                Ok(format!("{cmd} {quoted_prompt}"))
            }
        }
        other => Err(coded_with(
            "errors.unknownHarness",
            json!({ "harness": other }),
        )),
    }
}

pub async fn open_epic(
    app: &AppHandle,
    settings: &Settings,
    project: &ProjectConfig,
    workspace: &Path,
    epic: &Epic,
) -> Result<OpenReport, String> {
    let group = &project.group_path;
    let (projects, reports) = sync(app, group, &project.repos, workspace).await?;

    let tasks_dir = workspace.join("tasks");
    tokio::fs::create_dir_all(&tasks_dir)
        .await
        .map_err(|e| e.to_string())?;
    let existing = find_task_dir(&tasks_dir, &epic.iid);
    let is_new = existing.is_none();
    let task_dir =
        existing.unwrap_or_else(|| tasks_dir.join(format!("{}-{}", epic.iid, slugify(&epic.title))));
    tokio::fs::create_dir_all(&task_dir)
        .await
        .map_err(|e| e.to_string())?;
    let branch = task_dir
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();

    let mut created = Vec::new();
    let mut skipped = Vec::new();
    let mut available = Vec::new();
    for project in &projects {
        let repo = project.rel_path.clone();
        let dest = task_dir.join(&repo);
        if dest.exists() {
            available.push(repo);
            continue;
        }
        if let Some(error) = reports.iter().find(|r| r.repo == repo).and_then(|r| r.error.clone()) {
            skipped.push(RepoReport { repo, error: Some(error) });
            continue;
        }
        if let Some(parent) = dest.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| e.to_string())?;
        }
        match create_worktree(&workspace.join("repos").join(&repo), &dest, &branch).await {
            Ok(()) => {
                created.push(repo.clone());
                available.push(repo);
            }
            Err(error) => skipped.push(RepoReport { repo, error: Some(error) }),
        }
    }

    tokio::fs::write(task_dir.join("CONTEXT.md"), context_md(epic, &branch, &available))
        .await
        .map_err(|e| e.to_string())?;
    let instruction_files: &[&str] = match settings.harness.as_str() {
        "claude" => &["CLAUDE.md"],
        "opencode" => &["AGENTS.md"],
        _ => &["AGENTS.md", "CLAUDE.md"],
    };
    let instructions = instructions_md(group);
    for file in instruction_files {
        let path = task_dir.join(file);
        if !path.exists() {
            tokio::fs::write(&path, &instructions)
                .await
                .map_err(|e| e.to_string())?;
        }
    }

    let command = harness_command(settings, is_new)?;
    terminal::open(settings, &task_dir, &command).await?;

    Ok(OpenReport {
        task_dir: task_dir.to_string_lossy().into_owned(),
        created,
        skipped,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalRepoInfo {
    pub repo: String,
    /// Linked worktrees (under `tasks/`) that would stop working without the clone.
    pub worktrees: Vec<String>,
    /// Unsaved work that prevents deleting the clone.
    pub blocker: Option<Blocker>,
}

/// Paths of the worktrees linked to a clone (the first entry of `git worktree list` is the clone).
async fn linked_worktrees(repo_dir: &Path) -> Result<Vec<String>, String> {
    let list = git(repo_dir, &["worktree", "list", "--porcelain"]).await?;
    Ok(list
        .lines()
        .filter_map(|l| l.strip_prefix("worktree "))
        .skip(1)
        .map(String::from)
        .collect())
}

/// First unsaved work found: uncommitted changes, or commits that exist on no remote.
async fn unsaved_work(
    repo: &str,
    repo_dir: &Path,
    worktrees: &[String],
) -> Result<Option<Blocker>, String> {
    let main = repo_dir.to_string_lossy().into_owned();
    for path in std::iter::once(&main).chain(worktrees) {
        if !git(Path::new(path), &["status", "--porcelain"])
            .await?
            .is_empty()
        {
            return Ok(Some(Blocker {
                repo: repo.to_string(),
                kind: BlockerKind::Uncommitted,
                detail: Some(path.clone()),
            }));
        }
    }
    let unpushed = git(
        repo_dir,
        &["log", "--branches", "--not", "--remotes", "-n", "1", "--oneline"],
    )
    .await?;
    Ok((!unpushed.is_empty()).then(|| Blocker {
        repo: repo.to_string(),
        kind: BlockerKind::Unpushed,
        detail: None,
    }))
}

/// State of the local clones among `repos`; repos that are not cloned are ignored.
pub async fn inspect_local_repos(workspace: &Path, repos: &[String]) -> Vec<LocalRepoInfo> {
    let mut infos = Vec::new();
    for repo in repos {
        let dir = workspace.join("repos").join(repo);
        if !dir.join(".git").exists() {
            continue;
        }
        let worktrees = linked_worktrees(&dir).await.unwrap_or_default();
        let blocker = match unsaved_work(repo, &dir, &worktrees).await {
            Ok(blocker) => blocker,
            Err(e) => Some(Blocker {
                repo: repo.clone(),
                kind: BlockerKind::CheckFailed,
                detail: Some(e),
            }),
        };
        infos.push(LocalRepoInfo {
            repo: repo.clone(),
            worktrees,
            blocker,
        });
    }
    infos
}

/// Deletes the local clones that are safe to delete; the others are reported with their reason.
pub async fn remove_local_repos(workspace: &Path, repos: &[String]) -> Vec<RepoReport> {
    let mut reports = Vec::new();
    for info in inspect_local_repos(workspace, repos).await {
        let error = match info.blocker {
            Some(_) => Some(coded("errors.repoHasUnsavedWork")),
            None => tokio::fs::remove_dir_all(workspace.join("repos").join(&info.repo))
                .await
                .err()
                .map(|e| e.to_string()),
        };
        reports.push(RepoReport {
            repo: info.repo,
            error,
        });
    }
    reports
}
