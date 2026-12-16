import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask, message, open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ArrowDownUp,
  BrushCleaning,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from "lucide-react";
import "./App.css";
import GitLabAppHelp from "./GitLabAppHelp";
import PreferencesDialog from "./PreferencesDialog";
import ProjectDialog from "./ProjectDialog";
import { GITLAB_URL } from "./constants";
import {
  type TFunction,
  blockerText,
  errorText,
  isLanguage,
  useI18n,
} from "./i18n";
import type {
  AppState,
  CleanupInfo,
  Epic,
  EpicMergeRequests,
  MergeRequest,
  OpenReport,
  RepoReport,
  SyncProgress,
  TaskInfo,
  User,
} from "./types";

/**
 * GitLab labels are always the English ones, whatever the UI language: the board is stored in
 * GitLab and must not change when someone switches language.
 */
const STATUS_PREFIX = "status::";

/** Columns in display order. `key` is the suffix of the `status::<key>` label. */
const COLUMNS = [
  { key: "backlog" },
  { key: "in-progress" },
  { key: "testing" },
  { key: "done" },
] as const;

/** A view of the Epics older than this is refreshed when the user comes back to the app. */
const STALE_MS = 30_000;

/** A card with more MRs than this shows only their summary until expanded. */
const COLLAPSE_ABOVE = 3;

/** Toasts disappear on their own; errors stay a bit longer so they can be read. */
const NOTICE_MS = 6_000;
const ERROR_MS = 12_000;

const SIDEBAR_KEY = "braid.sidebarCollapsed";

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === "1";
  } catch {
    return false;
  }
}

const PIPELINE_ICON: Record<string, string> = {
  SUCCESS: "✓",
  FAILED: "✗",
  RUNNING: "…",
  PENDING: "…",
};

function mrLabel(t: TFunction, mr: MergeRequest): string {
  const state =
    mr.state === "opened" && mr.draft
      ? t("mr.draft")
      : mr.state === "opened" ||
          mr.state === "merged" ||
          mr.state === "closed" ||
          mr.state === "locked"
        ? t(`mr.${mr.state}`)
        : mr.state;
  const pipeline =
    mr.state === "opened" ? PIPELINE_ICON[mr.pipeline ?? ""] : "";
  return pipeline ? `${state} ${pipeline}` : state;
}

function MergeRequests({
  info,
  groupPath,
}: {
  info: EpicMergeRequests;
  groupPath: string;
}) {
  const { t } = useI18n();
  // Many MRs make a card tall: start collapsed past a few of them.
  const [expanded, setExpanded] = useState(
    info.mergeRequests.length <= COLLAPSE_ABOVE,
  );
  if (info.error) {
    return (
      <small className="error" title={errorText(t, info.error)}>
        {t("mr.unavailable")}
      </small>
    );
  }
  const mrs = info.mergeRequests;
  if (mrs.length === 0) return null;
  const merged = mrs.filter((m) => m.state === "merged").length;
  return (
    <div className="mrs">
      <button
        className={`mr-summary${merged === mrs.length ? " ok" : ""}`}
        title={expanded ? t("mr.hide") : t("mr.show")}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span className="chevron">
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
        {t("mr.summary", { merged, total: mrs.length })}
      </button>
      {expanded &&
        mrs.map((mr) => (
          <button
            key={mr.id}
            className={`chip ${mr.state}${mr.draft ? " draft" : ""}`}
            title={mr.title}
            onClick={() => openUrl(mr.webUrl)}
          >
            {mr.project.replace(`${groupPath}/`, "")} !{mr.iid} ·{" "}
            {mrLabel(t, mr)}
          </button>
        ))}
    </div>
  );
}

type TaskState = "active" | "archived";

/**
 * Column of an Epic from its `status::*` label. Without a label it is in the backlog, unless a
 * local task exists: the Epic is then "in progress" (or "done" if the task is archived).
 */
function columnOf(
  epic: Epic,
  task?: TaskState,
): (typeof COLUMNS)[number]["key"] {
  const status = epic.labels
    .find((l) => l.startsWith(STATUS_PREFIX))
    ?.slice(STATUS_PREFIX.length);
  const column = COLUMNS.find((c) => c.key === status)?.key ?? "backlog";
  if (column === "backlog" && task) {
    return task === "archived" ? "done" : "in-progress";
  }
  return column;
}

function summarize(t: TFunction, skipped: RepoReport[]): string {
  return skipped.map((r) => `${r.repo} (${errorText(t, r.error)})`).join("; ");
}

type Dialog =
  | { kind: "new" }
  | { kind: "edit"; openPicker: boolean }
  | { kind: "preferences" };

export default function App() {
  const { t, setLanguage } = useI18n();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [state, setState] = useState<AppState | null>(null);
  const [epics, setEpics] = useState<Epic[]>([]);
  const [tasks, setTasks] = useState<Record<string, TaskState>>({});
  const [mrs, setMrs] = useState<Record<string, EpicMergeRequests>>({});
  const [overColumn, setOverColumn] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const draggedId = useRef<string | null>(null);
  const lastLoad = useRef(0);
  const awaitingNewEpic = useRef(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [loading, setLoading] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<SyncProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [clientId, setClientId] = useState("");
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);

  const project =
    state?.projects.find((p) => p.dir === state.activeDir) ?? null;
  const projectDir = project && !project.missing ? project.dir : null;
  const reposSelected = (project?.repos.length ?? 0) > 0;

  const refreshState = useCallback(
    () => invoke<AppState>("get_state").then(setState),
    [],
  );

  useEffect(() => {
    setClientId(state?.oauthClientId ?? "");
  }, [state?.oauthClientId]);

  // The language chosen in the preferences wins over the one detected from the system.
  useEffect(() => {
    if (isLanguage(state?.language)) setLanguage(state.language);
  }, [state?.language, setLanguage]);

  /** MRs of the Epics outside the backlog; loaded apart so they do not delay the board. */
  const loadMrs = useCallback(
    async (list: Epic[], taskMap: Record<string, TaskState>) => {
      if (!projectDir) return;
      const keys = list
        .filter((e) => columnOf(e, taskMap[e.iid]) !== "backlog")
        .map((e) => ({ iid: e.iid, groupPath: e.groupPath }));
      if (keys.length === 0) {
        setMrs({});
        return;
      }
      try {
        const results = await invoke<EpicMergeRequests[]>(
          "list_merge_requests",
          { dir: projectDir, epics: keys },
        );
        setMrs(Object.fromEntries(results.map((r) => [r.iid, r])));
      } catch (e) {
        setError(errorText(t, e));
      }
    },
    [projectDir, t],
  );

  const loadEpics = useCallback(async () => {
    if (!projectDir) {
      setEpics([]);
      setTasks({});
      setMrs({});
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [list, taskList] = await Promise.all([
        invoke<Epic[]>("list_epics", { dir: projectDir }),
        invoke<TaskInfo[]>("list_tasks", { dir: projectDir }),
      ]);
      const taskMap: Record<string, TaskState> = Object.fromEntries(
        taskList.map((task) => [
          task.iid,
          task.archived ? "archived" : "active",
        ]),
      );
      setEpics(list);
      setTasks(taskMap);
      lastLoad.current = Date.now();
      loadMrs(list, taskMap);
    } catch (e) {
      setEpics([]);
      setTasks({});
      setMrs({});
      setError(errorText(t, e));
    } finally {
      setLoading(false);
    }
  }, [projectDir, loadMrs, t]);

  // When the user comes back to the app: Epic created in the browser, MRs merged meanwhile...
  const refreshOnFocus = useRef<() => void>(() => {});
  refreshOnFocus.current = () => {
    const stale = Date.now() - lastLoad.current > STALE_MS;
    if (user && !loading && (awaitingNewEpic.current || stale)) {
      awaitingNewEpic.current = false;
      loadEpics();
    }
  };
  useEffect(() => {
    const onFocus = () => refreshOnFocus.current();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    invoke<User | null>("current_user").then(setUser);
    refreshState();
    const unlistenSync = listen<SyncProgress>("sync-progress", (e) =>
      setSyncing(e.payload),
    );
    // A .braid file was opened (double-click): the project is already active on the Rust side.
    const unlistenOpened = listen("project-opened", () => refreshState());
    return () => {
      unlistenSync.then((f) => f());
      unlistenOpened.then((f) => f());
    };
  }, [refreshState]);

  useEffect(() => {
    setNotice(null);
    if (user) loadEpics();
    // Reload only when the user, the project or the group changes, not when the language does.
  }, [user, projectDir, project?.groupPath]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), ERROR_MS);
    return () => clearTimeout(id);
  }, [error]);

  function toggleSidebar() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(SIDEBAR_KEY, next ? "1" : "0");
    } catch {
      // The preference is only a convenience.
    }
  }

  async function login() {
    setError(null);
    setLoading(true);
    try {
      const id = clientId.trim();
      if (state && id !== (state.oauthClientId ?? "")) {
        setState(
          await invoke<AppState>("set_oauth_client_id", { clientId: id }),
        );
      }
      setUser(await invoke<User>("login"));
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setLoading(false);
    }
  }

  async function logout() {
    await invoke("logout");
    setUser(null);
    setEpics([]);
  }

  async function run(action: () => Promise<AppState>) {
    setError(null);
    try {
      setState(await action());
    } catch (e) {
      setError(errorText(t, e));
    }
  }

  /** Opens the GitLab Epic creation page; the list is read again when the user comes back. */
  async function newEpic() {
    if (!project) return;
    setError(null);
    awaitingNewEpic.current = true;
    try {
      await openUrl(`${GITLAB_URL}/groups/${project.groupPath}/-/epics/new`);
      setNotice(t("notice.newEpicOpened"));
    } catch (e) {
      awaitingNewEpic.current = false;
      setError(errorText(t, e));
    }
  }

  async function openProjectFile() {
    const path = await open({
      title: t("openProject.title"),
      filters: [{ name: t("openProject.filter"), extensions: ["braid"] }],
    });
    if (typeof path === "string") {
      await run(() => invoke<AppState>("open_project", { path }));
    }
  }

  async function syncRepos() {
    if (!projectDir) return;
    setError(null);
    setNotice(null);
    setSyncing({ done: 0, total: 0, repo: "" });
    try {
      const reports = await invoke<RepoReport[]>("sync_repos", {
        dir: projectDir,
      });
      const failed = reports.filter((r) => r.error);
      setNotice(
        failed.length
          ? t("sync.partial", {
              ok: reports.length - failed.length,
              total: reports.length,
              failures: summarize(t, failed),
            })
          : t("sync.done", { count: reports.length }),
      );
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setSyncing(null);
    }
  }

  /** Sets the status on GitLab and updates the labels of the displayed Epic. */
  async function applyStatus(epic: Epic, status: string) {
    const labels = await invoke<string[]>("set_epic_status", {
      dir: projectDir,
      epicGroupPath: epic.groupPath,
      iid: epic.iid,
      status,
    });
    setEpics((prev) =>
      prev.map((e) => (e.id === epic.id ? { ...e, labels } : e)),
    );
  }

  function setTask(iid: string, taskState: TaskState | null) {
    setTasks((prev) => {
      const next = { ...prev };
      if (taskState) next[iid] = taskState;
      else delete next[iid];
      return next;
    });
  }

  async function moveEpic(epic: Epic, target: (typeof COLUMNS)[number]["key"]) {
    if (!projectDir) return;
    const task = tasks[epic.iid];
    if (columnOf(epic, task) === target) return;
    setError(null);
    setNotice(null);

    if (target === "backlog" && task) {
      setError(t("epic.backlogBlocked", { iid: epic.iid }));
      return;
    }
    setMovingId(epic.id);
    try {
      if (task === "archived" && target !== "done") {
        const restore = await ask(t("restore.message", { iid: epic.iid }), {
          title: t("restore.title"),
          okLabel: t("restore.ok"),
          cancelLabel: t("restore.cancel"),
        });
        if (!restore) return;
        await invoke("restore_task", { dir: projectDir, iid: epic.iid });
        setTask(epic.iid, "active");
      }

      await applyStatus(epic, target);
      setNotice(
        t("epic.moved", { iid: epic.iid, column: t(`column.${target}`) }),
      );

      if (task === "active" && target === "done") {
        const archive = await ask(t("archive.message", { iid: epic.iid }), {
          title: t("archive.title"),
          okLabel: t("archive.ok"),
          cancelLabel: t("archive.cancel"),
        });
        if (archive) {
          await invoke("archive_task", { dir: projectDir, iid: epic.iid });
          setTask(epic.iid, "archived");
        }
      }
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setMovingId(null);
    }
  }

  async function cleanTask(epic: Epic) {
    if (!projectDir) return;
    setError(null);
    setNotice(null);
    try {
      const info = await invoke<CleanupInfo>("inspect_task_cleanup", {
        dir: projectDir,
        iid: epic.iid,
      });
      if (info.blockers.length > 0) {
        const list = info.blockers
          .map((b) => `- ${blockerText(t, b)}`)
          .join("\n");
        await message(t("cleanup.blockedMessage", { list }), {
          title: t("cleanup.blockedTitle"),
          kind: "warning",
        });
        return;
      }
      const confirmed = await ask(
        t("cleanup.confirmMessage", {
          task: info.task,
          repos: info.repos.join(", ") || t("cleanup.none"),
        }),
        {
          title: t("cleanup.confirmTitle"),
          kind: "warning",
          okLabel: t("cleanup.ok"),
          cancelLabel: t("cleanup.cancel"),
        },
      );
      if (!confirmed) return;
      await invoke("clean_task", { dir: projectDir, iid: epic.iid });
      setTask(epic.iid, null);
      setNotice(t("cleanup.done", { task: info.task }));
    } catch (e) {
      setError(errorText(t, e));
    }
  }

  async function openEpic(epic: Epic) {
    if (!projectDir) return;
    setError(null);
    setNotice(null);
    setOpeningId(epic.id);
    try {
      const report = await invoke<OpenReport>("open_epic", {
        dir: projectDir,
        epic,
      });
      setTasks((prev) => ({ ...prev, [epic.iid]: "active" }));
      // Opening an Epic from the backlog moves it to "in progress".
      let statusNote = "";
      if (columnOf(epic) === "backlog") {
        try {
          await applyStatus(epic, "in-progress");
        } catch (e) {
          statusNote = t("epic.statusNotUpdated", { error: errorText(t, e) });
        }
      }
      setNotice(
        t("epic.opened", {
          iid: epic.iid,
          dir: report.taskDir,
          count: report.created.length,
        }) +
          (report.skipped.length
            ? t("epic.skipped", { skipped: summarize(t, report.skipped) })
            : "") +
          statusNote,
      );
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setOpeningId(null);
      setSyncing(null);
    }
  }

  if (user === undefined || !state) {
    return <main className="center">{t("common.loading")}</main>;
  }

  if (user === null) {
    return (
      <main className="center">
        <h1>BrAId</h1>
        <div className="setup">
          <label>
            {t("setup.clientId")}
            <input
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder={t("setup.clientIdPlaceholder")}
              spellCheck={false}
            />
          </label>
          <GitLabAppHelp
            redirectUri={state.oauthRedirectUri}
            scopes={state.oauthScopes}
            defaultOpen={!state.oauthClientId}
          />
        </div>
        <button onClick={login} disabled={loading || !clientId.trim()}>
          {loading ? t("auth.waiting") : t("auth.signIn")}
        </button>
        {error && <p className="error">{error}</p>}
      </main>
    );
  }

  const busy = syncing !== null || openingId !== null || movingId !== null;
  const canWork = Boolean(projectDir) && reposSelected && !busy;

  const nav = (
    Icon: LucideIcon,
    label: string,
    onClick: () => void,
    disabled = false,
  ) => (
    <button
      className="nav"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <span className="nav-icon">
        <Icon size={17} />
      </span>
      <span className="nav-label">{label}</span>
    </button>
  );

  return (
    <div className={`app${collapsed ? " collapsed" : ""}`}>
      <aside className="sidebar">
        <div className="sidebar-head">
          <h1>BrAId</h1>
          <button
            className="icon"
            title={collapsed ? t("sidebar.expand") : t("sidebar.collapse")}
            aria-label={collapsed ? t("sidebar.expand") : t("sidebar.collapse")}
            onClick={toggleSidebar}
          >
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
        </div>

        <div className="sidebar-section">
          <select
            className="project-select"
            aria-label={t("sidebar.project")}
            value={state.activeDir ?? ""}
            onChange={(e) =>
              run(() =>
                invoke<AppState>("set_active_project", { dir: e.target.value }),
              )
            }
          >
            {state.projects.length === 0 && (
              <option value="">{t("header.noProject")}</option>
            )}
            {state.projects.map((p) => (
              <option key={p.dir} value={p.dir}>
                {p.name}
                {p.missing ? t("header.missing") : ""}
              </option>
            ))}
          </select>
          {nav(Plus, t("header.new"), () => setDialog({ kind: "new" }))}
          {nav(FolderOpen, t("header.open"), openProjectFile)}
          {project &&
            nav(Settings, t("header.settings"), () =>
              setDialog({ kind: "edit", openPicker: false }),
            )}
        </div>

        {project?.missing && (
          <p className="side-hint">
            {t("notice.projectMissing", {
              name: project.name,
              dir: project.dir,
            })}{" "}
            <button
              onClick={() => setDialog({ kind: "edit", openPicker: false })}
            >
              {t("notice.relink")}
            </button>
          </p>
        )}
        {projectDir && !reposSelected && (
          <p className="side-hint">
            {t("notice.noRepos")}{" "}
            <button
              onClick={() => setDialog({ kind: "edit", openPicker: true })}
            >
              {t("notice.chooseRepos")}
            </button>
          </p>
        )}

        <div className="sidebar-section">
          {nav(
            RefreshCw,
            loading ? t("common.loading") : t("header.refresh"),
            loadEpics,
            loading || !projectDir,
          )}
          {nav(ArrowDownUp, t("header.sync"), syncRepos, !canWork)}
        </div>

        <span className="spacer" />

        <div className="sidebar-section">
          {nav(SlidersHorizontal, t("header.preferences"), () =>
            setDialog({ kind: "preferences" }),
          )}
          <div className="user" title={user.name}>
            {user.name}
          </div>
          {nav(LogOut, t("auth.signOut"), logout)}
        </div>
      </aside>

      <main>
        <div className="toasts" role="status">
          {syncing && (
            <p className="toast">
              {t("notice.syncing", {
                progress:
                  syncing.total > 0 ? `${syncing.done}/${syncing.total}` : "",
                repo: syncing.repo,
              })}
            </p>
          )}
          {notice && (
            <p className="toast">
              <span>{notice}</span>
              <button
                className="icon"
                aria-label={t("toast.close")}
                onClick={() => setNotice(null)}
              >
                <X size={14} />
              </button>
            </p>
          )}
          {error && (
            <p className="toast error">
              <span>{error}</span>
              <button
                className="icon"
                aria-label={t("toast.close")}
                onClick={() => setError(null)}
              >
                <X size={14} />
              </button>
            </p>
          )}
        </div>

        {!project && <p className="empty">{t("notice.noProject")}</p>}

        {project && (
          <div className="board">
            {COLUMNS.map((col) => {
              const cards = epics.filter(
                (e) => columnOf(e, tasks[e.iid]) === col.key,
              );
              return (
                <section
                  key={col.key}
                  data-col={col.key}
                  className={`column${overColumn === col.key ? " over" : ""}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOverColumn(col.key);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setOverColumn(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setOverColumn(null);
                    const epic = epics.find((x) => x.id === draggedId.current);
                    draggedId.current = null;
                    if (epic) moveEpic(epic, col.key);
                    else setError(t("epic.dropUnknown"));
                  }}
                >
                  <div className="column-head">
                    <h2>
                      {t(`column.${col.key}`)} <small>{cards.length}</small>
                    </h2>
                    {col.key === "backlog" && (
                      <button
                        className="add"
                        onClick={newEpic}
                        disabled={!projectDir}
                        title={t("header.newEpic")}
                      >
                        <Plus size={13} /> {t("header.newEpic")}
                      </button>
                    )}
                  </div>
                  {cards.map((epic) => (
                    <article
                      key={epic.id}
                      className="card"
                      draggable={!busy}
                      onDragStart={(e) => {
                        draggedId.current = epic.id;
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", epic.id);
                      }}
                    >
                      <div>
                        <button
                          type="button"
                          className="iid"
                          title={t("epic.openInGitLab")}
                          aria-label={t("epic.openInGitLabWithIid", {
                            iid: epic.iid,
                          })}
                          onClick={() => {
                            if (epic.webUrl) {
                              openUrl(epic.webUrl).catch((e) =>
                                setError(errorText(t, e)),
                              );
                            }
                          }}
                          disabled={!epic.webUrl}
                        >
                          &amp;{epic.iid}
                        </button>{" "}
                        {epic.title}
                      </div>
                      {mrs[epic.iid] && (
                        <MergeRequests
                          info={mrs[epic.iid]}
                          groupPath={project?.groupPath ?? ""}
                        />
                      )}
                      <div className="card-actions">
                        {tasks[epic.iid] === "archived" ? (
                          <>
                            <span className="badge">
                              {t("epic.archivedBadge")}
                            </span>
                            <button
                              className="icon"
                              title={t("epic.clean")}
                              aria-label={t("epic.clean")}
                              onClick={() => cleanTask(epic)}
                              disabled={busy}
                            >
                              <BrushCleaning size={15} />
                            </button>
                          </>
                        ) : (
                          <button
                            className="open"
                            onClick={() => openEpic(epic)}
                            disabled={!canWork}
                          >
                            {openingId === epic.id
                              ? t("epic.preparing")
                              : t("epic.open")}
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </section>
              );
            })}
          </div>
        )}

        {dialog?.kind === "new" && (
          <ProjectDialog
            onDone={(next) => {
              setState(next);
              setDialog(null);
            }}
            onCancel={() => setDialog(null)}
          />
        )}
        {dialog?.kind === "edit" && project && (
          <ProjectDialog
            project={project}
            openPicker={dialog.openPicker}
            onDone={(next) => {
              setState(next);
              setDialog(null);
            }}
            onCancel={() => setDialog(null)}
          />
        )}
        {dialog?.kind === "preferences" && (
          <PreferencesDialog
            state={state}
            onDone={(next) => {
              // The tokens belong to the previous application: sign in again with the new one.
              if (next.oauthClientId !== state.oauthClientId) void logout();
              setState(next);
              setDialog(null);
            }}
            onCancel={() => setDialog(null)}
          />
        )}
      </main>
    </div>
  );
}
