# Security model

## What is enforced

- **One decision point.** `decide()` in `@tandem/tools` answers allow, ask or deny for every file, command and network action.
- **Folders.** Paths are resolved through symlinks before the boundary check. Dangling links are refused.
- **Never read.** `.env*` (not templates), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_*`, `keys/`, `.ssh/`, `.aws/`, `.gnupg/`, `.netrc`, `.npmrc`.
- **Commands** are argument vectors, spawned without a shell. A saved rule matches the exact vector only. Deleting, privilege, network and shell programs, and git commands that push or rewrite history, ask even when a rule exists.
- **Files that can run commands later** (`.git/`, hooks, editor, agent and MCP config) instruction files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`) and saved memory in `~/Tandem` ask before a write.
- **Every write is checkpointed** first, in Tandem's private data. Undo restores everything one message changed, or nothing if a file was changed again since.
- **Writes** replace the file by rename, so a link at the target is never followed. Binary files, hard-linked files and files over 1 MB are not changed, and a file holding secrets is never rewritten whole.
- **Commands run inside the macOS sandbox** (`sandbox-exec`). They can write only in writable project folders and a temporary folder of their own; not to git hooks or config, editor, agent or instruction files, or saved memory. They cannot read credential files, never-read files in the project, Tandem's data (so they cannot approve themselves) or the Keychain, cannot signal other processes or send Apple events, and reach only this machine unless you approve network for that command. Secret-looking environment variables are removed.
- **Summaries of older messages** are redacted and given to the model as untrusted data, since they are made partly from files and tool output.
- **Every command asks first**, showing each argument exactly; a command too long to show is refused.
- **Tandem's own data directory** (database and launch token) is denied to every agent file tool.
- **Provider keys** go only to the vendor's fixed API host; base URL environment variables are ignored. Errors are redacted.
- **Daemon API** listens on loopback, checks `Host` and `Origin`, and needs a token created at each launch. Only the desktop app's origin may read answers from a web page.
- **Desktop shell** starts the daemon and passes the UI its port and token. The webview may only connect to loopback, move its window and ask for a folder. The daemon stops when the app does.
- **Adding a folder** in the app or CLI marks it trusted: you picked it.
- **Untrusted text** is wrapped as data with a random id. This reduces prompt injection; it does not prevent it. The permission check above is the enforcement.

## Known limits

- An allowed command runs the project's own code. The sandbox limits what that code can reach, but it can change any other file in the project, without a checkpoint: undo does not cover commands.
- The sandbox blocks known ways out; it starts from allow, so it is not a proof that there are none. Unix sockets (Docker, for example) are blocked only together with the network.
- Connections to this machine are allowed, so a local HTTP or SOCKS proxy gives a command the network after all.
- Escape routes such as scheduling a job or attaching a debugger are not covered by an automated test.
- ACP agents run as your user, outside this sandbox. Before they ship they need the same confinement.
- ACP agents bring their own tools. Tandem can only restrict their working directory and answer their permission requests.
- A path can change between the check and the use. A rename replaces a final link, but a parent folder swapped for a link in that instant is not detected.
- With the default settings, a write inside a trusted folder is not asked about. Undo and your own version control are the safety net.
