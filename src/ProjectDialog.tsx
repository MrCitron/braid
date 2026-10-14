import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask, message, open } from "@tauri-apps/plugin-dialog";
import RepoPicker from "./RepoPicker";
import { blockerText, errorText, useI18n } from "./i18n";
import type { AppState, LocalRepoInfo, Project, RepoReport } from "./types";

interface Props {
  /** Absent when creating a project. */
  project?: Project;
  /** Opens the repo selection right away. */
  openPicker?: boolean;
  onDone: (state: AppState) => void;
  onCancel: () => void;
}

export default function ProjectDialog({
  project,
  openPicker = false,
  onDone,
  onCancel,
}: Props) {
  const { t } = useI18n();
  const [name, setName] = useState(project?.name ?? "");
  const [groupPath, setGroupPath] = useState(project?.groupPath ?? "");
  const [dir, setDir] = useState(project?.dir ?? "");
  const [repos, setRepos] = useState<string[]>(project?.repos ?? []);
  const [picking, setPicking] = useState(openPicker && Boolean(project));
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function pickDir() {
    const picked = await open({
      directory: true,
      canCreateDirectories: true,
      title: t("project.pickDirTitle"),
    });
    if (typeof picked === "string") setDir(picked);
  }

  /** Offers to delete the local clones of the repos that were just deselected. */
  async function offerRepoCleanup(workDir: string, removed: string[]) {
    if (removed.length === 0) return;
    const infos = await invoke<LocalRepoInfo[]>("inspect_local_repos", {
      dir: workDir,
      repos: removed,
    });
    if (infos.length === 0) return;

    const deletable = infos.filter((i) => !i.blocker);
    const list = infos
      .map((i) => {
        if (i.blocker) {
          return `- ${t("repoCleanup.kept", { repo: i.repo, reason: blockerText(t, i.blocker) })}`;
        }
        return i.worktrees.length
          ? `- ${t("repoCleanup.worktrees", { repo: i.repo, count: i.worktrees.length })}`
          : `- ${i.repo}`;
      })
      .join("\n");

    if (deletable.length === 0) {
      await message(t("repoCleanup.keptMessage", { list }), {
        title: t("repoCleanup.keptTitle"),
      });
      return;
    }
    const confirmed = await ask(t("repoCleanup.confirmMessage", { list }), {
      title: t("repoCleanup.confirmTitle"),
      kind: "warning",
      okLabel: t("repoCleanup.ok"),
      cancelLabel: t("repoCleanup.cancel"),
    });
    if (!confirmed) return;
    const reports = await invoke<RepoReport[]>("remove_local_repos", {
      dir: workDir,
      repos: deletable.map((i) => i.repo),
    });
    const failed = reports.filter((r) => r.error);
    if (failed.length > 0) {
      await message(
        failed.map((r) => `- ${r.repo}: ${errorText(t, r.error)}`).join("\n"),
        { title: t("repoCleanup.failedTitle"), kind: "error" },
      );
    }
  }

  async function save() {
    setError(null);
    setBusy(true);
    try {
      if (!dir) throw "i18n:project.dirRequired";
      if (!project) {
        onDone(
          await invoke<AppState>("create_project", {
            dir,
            name,
            groupPath,
            repos,
          }),
        );
        return;
      }
      if (dir !== project.dir) {
        if (!project.missing) {
          const confirmed = await ask(
            t("project.moveMessage", { from: project.dir, to: dir }),
            {
              title: t("project.moveTitle"),
              kind: "warning",
              okLabel: t("project.moveOk"),
              cancelLabel: t("common.cancel"),
            },
          );
          if (!confirmed) return;
        }
        await invoke("move_project", { dir: project.dir, newDir: dir });
      }
      const next = await invoke<AppState>("update_project", {
        dir,
        name,
        groupPath,
        repos,
      });
      await offerRepoCleanup(
        dir,
        project.repos.filter((r) => !repos.includes(r)),
      );
      onDone(next);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!project) return;
    const confirmed = await ask(t("project.removeMessage"), {
      title: t("project.removeTitle"),
      okLabel: t("project.removeOk"),
      cancelLabel: t("common.cancel"),
    });
    if (!confirmed) return;
    try {
      onDone(await invoke<AppState>("remove_project", { dir: project.dir }));
    } catch (e) {
      setError(e);
    }
  }

  return (
    <div className="backdrop" onClick={onCancel}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>{project ? t("project.titleEdit") : t("project.titleNew")}</h2>
        {project?.missing && (
          <p className="error">{t("project.missingWarning")}</p>
        )}

        <label>
          {t("project.name")}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="datalake"
          />
        </label>

        <label>
          {t("project.group")}
          <input
            value={groupPath}
            onChange={(e) => setGroupPath(e.target.value)}
            placeholder="my-org/my-group"
          />
          <small>{t("project.groupHint")}</small>
        </label>

        <label>
          {t("project.dir")}
          <div className="row">
            <input
              readOnly
              value={dir}
              placeholder={t("project.dirPlaceholder")}
            />
            <button onClick={pickDir}>{t("project.choose")}</button>
          </div>
          <small>
            {t("project.dirHint")}
            {project && t("project.dirHintMove")}
          </small>
        </label>

        <label>
          {t("project.repos")}
          <div className="row">
            <span className="grow">
              {t("project.reposSelected", { count: repos.length })}
            </span>
            <button onClick={() => setPicking(true)} disabled={!groupPath.trim()}>
              {t("project.chooseRepos")}
            </button>
          </div>
        </label>

        {error != null && <p className="error">{errorText(t, error)}</p>}
        <div className="row actions">
          {project && (
            <button className="danger" onClick={remove}>
              {t("project.remove")}
            </button>
          )}
          <span className="spacer" />
          <button onClick={onCancel}>{t("common.cancel")}</button>
          <button className="primary" onClick={save} disabled={busy}>
            {busy
              ? t("project.working")
              : project
                ? t("common.save")
                : t("project.create")}
          </button>
        </div>
      </div>

      {picking && (
        <RepoPicker
          groupPath={groupPath}
          selected={repos}
          onDone={(selected) => {
            setRepos(selected);
            setPicking(false);
          }}
          onCancel={() => setPicking(false)}
        />
      )}
    </div>
  );
}
