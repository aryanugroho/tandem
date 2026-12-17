# M0 spikes

Checked on macOS, Apple silicon.

## Daemon as a Tauri sidecar

The daemon ships as one binary built with `bun build --compile` (Bun 1.4.5, `pnpm build:sidecar`, about 88 MB).
Development and tests stay on Node.

- Bun 1.3 has no `node:sqlite`; 1.4.5 does, including FTS5.
- Node's single-executable build is disabled in the Homebrew package, so it was not used.
- The compiled binary starts, writes `daemon.json` and answers `GET /health`.

## Claude Code over ACP

`@agentclientprotocol/claude-agent-acp` 0.118.1 with `CLAUDE_CODE_EXECUTABLE` set to the installed `claude`.

- It uses the existing Claude Code login. No API key is needed.
- The bundled CLI (about 360 MB) does not need to ship when the installed one is used.
- The session starts in the mode from the user's own settings (here `auto`). The client must set mode `default` before the first prompt.
- In `default` mode a file write sends `session/request_permission`, and rejecting it left the file uncreated.
- A read inside the working directory sends no permission request. Never-read files are therefore not protected by permission requests alone. **Open for M4:** deny rules passed to the adapter, and whether the user's own allow rules skip the request.
- `usage_update` carries `_meta["_claude/rateLimit"]` with five-hour and seven-day utilisation and reset times. The quota guard can read it.
- A trivial prompt used about 158k tokens (mostly cache) because the user's global instructions, plugins and MCP servers load.

## Not checked

- Codex and Gemini over ACP: neither CLI is installed.
- Embedded browser overlay and dock icon swap: with the desktop shell.
- Video provider: not chosen.

## Rules this adds for M4

- Set the mode back to `default` whenever the agent reports a mode or config change, and never offer `bypassPermissions`.
- Tests use an in-process fake ACP agent, not a real account.
