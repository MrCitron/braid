export interface User {
  username: string;
  name: string;
}

export interface Epic {
  id: string;
  iid: string;
  title: string;
  description: string;
  webUrl: string;
  groupPath: string;
  state: string;
  labels: string[];
}

export interface Project {
  dir: string;
  name: string;
  groupPath: string;
  repos: string[];
  /** The directory or the project file cannot be found. */
  missing: boolean;
}

export interface AppState {
  terminal: "iterm2" | "terminal" | "custom";
  terminalPath: string | null;
  harness: "claude" | "opencode" | "custom";
  harnessCommand: string | null;
  /** UI language chosen by the user, `null` until they pick one. */
  language: string | null;
  /** Application ID of the user's GitLab OAuth application, `null` until configured. */
  oauthClientId: string | null;
  /** Redirect URI and scopes to give when creating the GitLab application. */
  oauthRedirectUri: string;
  oauthScopes: string;
  activeDir: string | null;
  projects: Project[];
}

export interface RepoReport {
  repo: string;
  error: string | null;
}

/** Unsaved work that prevents deleting a clone or a task. */
export interface Blocker {
  repo: string;
  kind: "uncommitted" | "unpushed" | "checkFailed";
  detail: string | null;
}

export interface LocalRepoInfo {
  repo: string;
  /** Linked worktrees (in tasks/) that would stop working without the clone. */
  worktrees: string[];
  blocker: Blocker | null;
}

export interface MergeRequest {
  id: string;
  iid: string;
  title: string;
  webUrl: string;
  /** `opened`, `merged`, `closed` or `locked`. */
  state: string;
  draft: boolean;
  /** Full path of the repo. */
  project: string;
  /** Status of the latest pipeline (`SUCCESS`, `FAILED`...). */
  pipeline: string | null;
}

export interface EpicMergeRequests {
  iid: string;
  mergeRequests: MergeRequest[];
  error: string | null;
}

export interface TaskInfo {
  iid: string;
  archived: boolean;
}

export interface CleanupInfo {
  /** Name of the task directory, identical to the branch name. */
  task: string;
  repos: string[];
  blockers: Blocker[];
}

export interface OpenReport {
  taskDir: string;
  created: string[];
  skipped: RepoReport[];
}

export interface SyncProgress {
  done: number;
  total: number;
  repo: string;
}
