# BrAId

Multi-tasking on multi-repo projects with AI agents.

BrAId shows the Epics of a GitLab group as a kanban board. Opening an Epic creates an isolated local environment (one `git worktree` per repo of the project) and starts an AI coding agent ([Claude Code](https://claude.com/claude-code), [OpenCode](https://opencode.ai), or a custom command) in your terminal, ready to work on it. Several Epics can move forward in parallel without getting in each other's way.

Desktop application built with [Tauri](https://tauri.app) and React. macOS first. The interface is available in English and French.

## How it works

- **Kanban**: the columns (Backlog, In progress, Testing, Done) are scoped labels `status::*` on the Epics. Dragging a card updates the label in GitLab. The labels are always the English ones (`status::in-progress`...), whatever the language of the interface, so switching language never changes what is stored in GitLab.
- **Project**: a working directory bound to a GitLab group, described by a `<name>.braid` file (name, group, selected repos). Double-clicking this file opens the application on the project.
- **Task**: opening an Epic creates `tasks/<iid>-<slug>/` with one worktree per selected repo, all on the branch `<iid>-<slug>`, then a terminal (iTerm2, Terminal.app or custom) running the configured AI agent (`claude`, `opencode`, or a custom command).
- **Merge requests**: the agent opens them from every changed repo, with the Epic reference (`group&iid`) in the description. The cards show the state of the linked MRs.
- **Archiving**: moving an Epic to Done offers to archive its task (`tasks/archived/`). The broom button then deletes the worktrees, the local branches and the directory, unless some work is unsaved.

Working directory of a project:

```
<directory>/
  datalake.braid        # project file
  repos/                # clones of the selected repos
  tasks/
    12-my-task/         # one worktree per repo, branch 12-my-task
    archived/           # archived tasks
```

## Requirements

- A Mac with Apple silicon (macOS first; Intel is not supported).
- GitLab with Epics (Premium or Ultimate).
- `git` and an SSH key configured for GitLab (repos are cloned over SSH).
- At least one supported AI coding CLI installed in your `PATH` (for example [Claude Code](https://claude.com/claude-code) or [OpenCode](https://opencode.ai)).
- To develop: Node.js, Rust and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

## GitLab setup

Authentication uses OAuth2 (Authorization Code + PKCE, no secret). Create a GitLab application (*Preferences → Applications*):

- **Redirect URI**: `http://127.0.0.1:51789/callback`
- **Confidential**: unchecked
- **Scopes**: `api`, `read_user`

Then paste its **Application ID** on the sign-in screen (it can be changed later in the preferences). BrAId shows these same steps in the app, with a button to copy the redirect URI.

The ID is not a secret (public client with PKCE) and is stored in the application settings, not in the code: everybody uses their own GitLab application.

## Development

```sh
npm install
npm run tauri dev
```

Open a project at launch: `npm run tauri dev -- -- /path/to/project.braid`.

## Build

```sh
npm run tauri build
```

Packaged builds are published on the [Releases](../../releases) page; see [docs/RELEASING.md](docs/RELEASING.md) for how a release is made.

The `.braid` file association (double-click) only works in the packaged application.

## Translating

All the interface texts live in `src/i18n.tsx`. English is the source language; add a language by adding a dictionary typed like `fr` (the compiler lists the missing keys) and an entry in `LANGUAGES`.

## Contributing

Conventions and architecture notes for contributors and AI agents are in [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE).
