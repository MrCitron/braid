# Gotchas

Non-obvious things learned while building BrAId. Read before changing the related area.

## Running and building

- `npm run tauri dev` is a long-running process: start it in the background and do not block waiting on it. A first Rust build takes minutes.
- The `.braid` file association (double-click) and the macOS "open file" event only work in the **packaged** app, not in `tauri dev`. In dev, pass the path: `npm run tauri dev -- -- /path/to/project.braid`.
- The packaged app is unsigned: Gatekeeper may block it (right-click → Open, or `xattr -cr BrAId.app`).
- Moving the repository directory breaks the Cargo build script, which keeps absolute paths: run `cargo clean` in `src-tauri/` (the `target/` directory is several GiB).
- Pin `keyring` to v3 (v4 changed its API). `reqwest` needs the `rustls` and `form` features.

## GitLab

- `updateEpic` needs numeric label ids, not global ids (`gid://...`); it ignores the latter without any error.
- The `updateEpic` response can be stale. After a status change, read the labels again and fail with `errors.statusNotApplied` if the status is not there.
- `status::*` labels may not exist yet in a group: create them (with colors) before assigning them.
- The MR lookup searches `group&iid` in the MR text, then filters with an exact match, and also queries by source branch.

## Git

- Worktrees store absolute paths. Moving the project directory, or renaming a task directory (archive/restore), requires `git worktree repair` from each clone.
- Deleting a clone breaks the worktrees linked to it: they keep their files but git stops working there.
- Branch slugs are cut at 40 characters, possibly in the middle of a word.

## UI

- Drag and drop: Tauri's native handler swallows HTML5 drag events, hence `dragDropEnabled: false`. The dragged id is kept in a ref because `dataTransfer` is not reliable in the webview.
- The window refreshes the board on focus only when the data is older than 30 seconds, or right after "New Epic".
- Native dialogs (`ask`, `message`, `open`) come from `@tauri-apps/plugin-dialog`; they are not React components.
- Changing the OAuth application ID in the preferences signs the user out, because the tokens belong to the previous application.

## Authorship

- Author and copyright are written "Metin OSMAN" (surname in capitals), in `package.json`, `Cargo.toml` and `tauri.conf.json`.
- The bundle identifier is `com.metinosman.braid`. The settings and the keychain entry use it, so do not change it lightly: users would lose their configuration.
