# Security model

## What is enforced

- **One decision point.** `decide()` in `@tandem/tools` answers allow, ask or deny for every file, command and network action.
- **Folders.** Paths are resolved through symlinks before the boundary check. Dangling links are refused.
- **Never read.** `.env*` (not templates), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_*`, `keys/`, `.ssh/`, `.aws/`, `.gnupg/`, `.netrc`, `.npmrc`.
- **Commands** are argument vectors, spawned without a shell. A saved rule matches the exact vector only. Deleting, privilege, network and shell programs, and git commands that push or rewrite history, ask even when a rule exists.
- **Files that can run commands later** (`.git/`, hooks, editor, agent and MCP config) instruction files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`) and saved memory in `~/Tandem` ask before a write.
- **Every write is checkpointed** first, in Tandem's private data. Undo restores everything one message changed. A file changed again since is overwritten only when you choose to, and Redo can bring that edit back.
- **Writes** replace the file by rename, so a link at the target is never followed. Binary files, hard-linked files and files over 1 MB are not changed, and a file holding secrets is never rewritten whole.
- **Commands run inside the macOS sandbox** (`sandbox-exec`), which is closed by default. They can write only in writable project folders and a temporary folder of their own; not to a `.git` entry, git hooks, config, `commondir` or `gitdir`, editor, agent or instruction files, or saved memory. They cannot read credential files, never-read files in the project or Tandem's data (so they cannot approve themselves), and can reach only a few macOS services, so the Keychain, Apple events, opening apps and creating jobs are not available. They reach only this machine unless you approve network for that command. Secret-looking environment variables are removed.
- **Summaries of older messages** are redacted and given to the model as untrusted data, since they are made partly from files and tool output.
- **Outside agents** (Claude Code, Codex, Gemini, Antigravity over ACP) run with everything they start under their own `sandbox-exec` profile. It is open except for: writes (only the thread's own worktree, the agent's state folders and a temporary folder), never-read files in the project, Tandem's data, other credential files, the agent's own hooks and instruction files, Apple events, opening apps, scheduled jobs and Unix sockets. Without a worktree a thread cannot edit. A research thread cannot write. Permission requests come to you, are never answered "always", and a request too long to show is refused; a mode that acts without asking is refused. API keys are removed from their environment.
- **Every command asks first**, showing each argument exactly; a command too long to show is refused.
- **Tandem's own data directory** (database and launch token) is denied to every agent file tool.
- **Provider keys** go only to the vendor's fixed API host; base URL environment variables are ignored. Errors are redacted.
- **Daemon API** listens on loopback, checks `Host` and `Origin`, and needs a token created at each launch. Only the desktop app's origin may read answers from a web page.
- **Desktop shell** starts the daemon and passes the UI its port and token. The webview may only connect to loopback, move its window and ask for a folder. The daemon stops when the app does.
- **Adding a folder** in the app or CLI marks it trusted: you picked it.
- **Untrusted text** is wrapped as data with a random id. This reduces prompt injection; it does not prevent it. The permission check above is the enforcement.

## Known limits

- An allowed command runs the project's own code. The sandbox limits what that code can reach, but it can change any other file in the project, without a checkpoint: undo does not cover commands.
- **Project memory** (`~/Tandem/projects/<name>/memory`) is read into every chat and thread of the project as conventions to follow. Agents add to it only with your approval of the exact text (one paragraph, no invisible characters), their file tools cannot write it, read-only threads cannot add to it, commands cannot write it, and text that looks like a secret is refused. Only plain files are read.
- **Project folders** you add may not be, hold or sit inside `~/Tandem` or Tandem's own data, or hold your home directory. Changing them makes saved rules ask again. **Pinned files** are agent-writable, so their text is given to the model as data, not as instructions; never-read files cannot be pinned.
- **A saved rule** allows one exact command in one project, and is made only from a command you were shown and allowed. It never covers network access, deleting commands, wrappers, or git beyond reading, adding and committing. After an agent, an undo or a command without a rule changes anything under the project, it asks once more. Changes made outside Tandem (your editor, `git pull`) do not make it ask, and outside agents do not use these rules.
- **A writing thread in a git project works in its own worktree** under `~/Tandem/.worktrees`, started from the last commit. It can read the project folder but not change it, and its commands cannot write any git data: no commits, refs, objects, hooks or config. When it finishes, Tandem commits its changes to the thread's own branch, outside the sandbox, with hooks and fsmonitor off; filters your repository already configures (such as LFS) still run. Other threads' and other projects' worktrees are closed to it. Saved rules do not apply there. A worktree is removed only when you ask, and never with uncommitted work; ignored files in it, such as build output, go with it.
- **Known limit:** a thread without a worktree, and the coordinator, work in your checkout. A command you approve there can write `.git/objects` and so change what a branch holds, just as it can edit a script you run later. `.lintstagedrc*` and `*.code-workspace` files are not on the protected list.
- A sandbox is not a proof that there is no way out. Commands may read any file that is not listed above.
- Connections to this machine are allowed, so a local HTTP or SOCKS proxy gives a command the network after all.
- A program a command starts in its own session outlives the command. It stays inside the sandbox, but it can keep changing project files after you have looked at them.
- An agent can create a bare git repository under another name inside a project. Running git inside that folder yourself would use its config.
- Escape routes such as scheduling a job or attaching a debugger are not covered by an automated test.
- **Outside agents bring their own tools.** Their sandbox is the only hard limit: they have the network and their own sign-in, they read any file that is not listed above, they act without asking whenever their own settings allow it, and what they change is not checkpointed. Claude Code reads its sign-in with `/usr/bin/security`, which could read other Keychain items too; the other agents may not run it. Gemini and Antigravity share `~/.gemini`. None has been tried with a real signed-in account yet.
- A path can change between the check and the use. A rename replaces a final link, but a parent folder swapped for a link in that instant is not detected.
- With the default settings, a write inside a trusted folder is not asked about. Undo and your own version control are the safety net.
