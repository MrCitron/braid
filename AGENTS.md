# AGENTS.md

Guidance for AI coding agents (Claude Code, opencode, Codex, Cursor...) working on this repository. Humans should find it useful too. `README.md` covers installation and usage; this file covers how the code is organized and the rules to follow.

## What BrAId is

A desktop application (Tauri 2: Rust backend + React/TypeScript UI, macOS on Apple silicon first; Intel is not supported) to work on several tasks in parallel on multi-repo projects with AI agents.

- It lists the Epics of a GitLab group as a kanban board.
- Opening an Epic creates a local task directory with one git worktree per selected repo, then starts an AI coding agent (Claude Code, OpenCode, or a custom command) in an external terminal.
- The agent opens the merge requests, each one citing the Epic (`group&iid`).

## Commands

```sh
npm install
npm run tauri dev        # run the app in development
npm run tauri build      # package the app
npx tsc --noEmit         # type-check the UI
npx vite build           # build the UI only
cd src-tauri && cargo check   # type-check the backend
```

There is no test suite yet: before finishing a change, run `npx tsc --noEmit` and `cargo check`.

## Layout

| Path | Role |
|---|---|
| `src-tauri/src/lib.rs` | Tauri commands and application state; entry point of every UI action |
| `src-tauri/src/auth.rs` | OAuth2 PKCE login (loopback redirect), tokens in the system keychain |
| `src-tauri/src/gitlab.rs` | GitLab GraphQL: Epics, projects, labels, status changes, merge requests |
| `src-tauri/src/workspace.rs` | Cloning/fetching repos, creating worktrees, generating the agent context, opening an Epic |
| `src-tauri/src/tasks.rs` | Listing, archiving, restoring and cleaning tasks |
| `src-tauri/src/project.rs` | `<name>.braid` project files, moving a project directory |
| `src-tauri/src/settings.rs` | Application settings (terminal, language, OAuth application ID, known projects) |
| `src-tauri/src/terminal.rs` | Launching the external terminal |
| `src-tauri/src/error.rs` | User-facing error codes (see below) |
| `src/App.tsx` | Main UI: sidebar, kanban, toasts |
| `src/*Dialog.tsx`, `RepoPicker.tsx`, `GitLabAppHelp.tsx` | Dialogs and helpers |
| `src/i18n.tsx` | Translations (English and French) |
| `src/App.css` | Styles and theme (CSS variables) |
| `scripts/release.mjs`, `.github/workflows/` | Release automation and CI |

## Rules

### Language
- Code, comments, documentation, commit messages and PR descriptions are in **English**.
- UI texts are localized in `src/i18n.tsx`. English is the source language. The `fr` dictionary is typed `Record<Key, string>`, so a missing key fails type-checking. Never hardcode a user-visible string in a component.
- Plural keys use the `_one` / `_other` suffixes; parameters use `{name}`.
- Backend errors meant for the user are returned as `i18n:<key>[:<json args>]` (see `error.rs`) and translated by `errorText()`. Technical errors (git, GitLab) stay plain English.
- `CONTEXT.md` and `CLAUDE.md` / `AGENTS.md` generated inside each task are always in English, because the agent reads them.

### GitLab
- The board columns are the scoped labels `status::backlog`, `status::in-progress`, `status::testing`, `status::done`. **These labels are never translated**, whatever the UI language: they are stored in GitLab.
- `updateEpic` only accepts numeric label ids and silently ignores global ids. The mutation response can be stale, so labels are read again and the status verified after each change.
- Closing an Epic stays a manual decision: moving a card to Done does not close it.
- The GitLab instance is currently `gitlab.com` (`src-tauri/src/config.rs`, `src/constants.ts`).

### Authentication and secrets
- OAuth2 Authorization Code + PKCE, public client, no secret. Redirect URI `http://127.0.0.1:51789/callback`, scopes `api read_user`.
- The OAuth application ID is a user setting (sign-in screen, preferences). **Never put an application ID, token, group path or any organization-specific value in the code, docs or tests.**
- Tokens live in the system keychain, together with the application ID they were issued to.

### Git and worktrees
- Call the `git` CLI (through the `git()` helper in `workspace.rs`); do not add a git library.
- Git stores absolute paths for worktrees. After moving, archiving or restoring a directory, run `git worktree repair`.
- Never delete a clone or a task that holds unsaved work: check uncommitted changes and commits that exist on no remote (`git log --branches --not --remotes`) first, and report them as structured blockers.

### UI
- Drag and drop is HTML5 with `dragDropEnabled: false` in `tauri.conf.json`; the dragged id is kept in a ref.
- Notifications are floating toasts that disappear on their own; they must never shift the layout.
- Icons come from `lucide-react`. Colors come from the CSS variables in `App.css` (palette of the application icon, light and dark schemes); do not hardcode colors in components.

## Behavior of the board

- An Epic with a local task cannot go back to the backlog.
- Opening an Epic from the backlog moves it to "in progress".
- Moving a card to Done offers to archive its task (`tasks/archived/`); moving it out of Done restores the task.
- The broom button deletes an archived task (worktrees, local branches, directory) unless work is unsaved.
- Deselecting a repo offers to delete its local clone, unless it holds unsaved work.

## Project directory layout

```
<directory>/
  <name>.braid          # JSON: name, groupPath, repos
  repos/                # clones of the selected repos
  tasks/
    <iid>-<slug>/       # one worktree per repo, branch <iid>-<slug>
    archived/
```

Application settings live in `~/Library/Application Support/com.metinosman.braid/settings.json`.

## More

- [docs/agents/gotchas.md](docs/agents/gotchas.md): pitfalls already hit (GitLab API quirks, worktrees, build, drag and drop). Read it before touching those areas.

## Out of scope for now

- Embedded terminal (xterm.js + PTY).
- Child issues per repo.
- Forcing a card back to the backlog (with deletion of the local task).
- Self-hosted GitLab (the instance is hardcoded).

## Commits and releases

- Commit subjects follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat(scope): ...`, `fix: ...`, `docs: ...`), in English and imperative mood: the changelog is generated from them.
- Do not edit `CHANGELOG.md` or version numbers in a feature or fix change; the `Release` workflow does it. See [docs/RELEASING.md](docs/RELEASING.md).
- Do not add `Co-Authored-By` trailers unless the maintainer asks.
