# Tandem

A local-first, open-source agentic development environment built around one persistent coordinator per project. macOS only for now.

**Status:** early development. It can read and change files in your project, with a checkpoint before every change; commands run in a macOS sandbox, after you allow each one. See [docs/frames.md](docs/frames.md).

## Develop

Needs Node 26 or newer.

```bash
npx pnpm@12 install
npx pnpm@12 check
npx pnpm@12 e2e
```

`check` runs the type checker and all tests with a 100% coverage gate. `e2e` starts the real daemon, CLI and UI against a stand-in model (the UI test needs Google Chrome); run it before merging.

## The app

Needs Rust and the Xcode command line tools. Apple silicon only for now.

```bash
scripts/build-app.sh --open
```

One command: checks Node, Rust and Xcode tools, installs, builds and opens `dist/Tandem.app`. It is signed ad-hoc (no Apple Developer ID), so a copy that arrives by download or AirDrop is blocked by Gatekeeper until you choose Open Anyway in System Settings, Privacy & Security, or run `xattr -dr com.apple.quarantine Tandem.app`. `--zip` also writes `dist/Tandem.zip`. The raw build is at `apps/desktop/src-tauri/target/release/bundle/macos/Tandem.app` (`npx pnpm@12 app`). You need your own provider API key, kept in the macOS Keychain. Add it in the app under Settings, Providers, or from a terminal:

```bash
node apps/cli/src/bin.ts key set anthropic
```

Then add a project folder with the + next to Projects.

`npx pnpm@12 check:shell` lints the Rust shell.

### Releasing and updates

Installed copies update themselves (Settings, General) from GitHub Releases, and only accept a download signed with the update key. To ship a version: `scripts/release.sh bump 0.2.0`, commit and merge that, then `scripts/release.sh --key PATH --publish` on main. Without `--publish` it only builds `dist/release/`. `--key` is required (there is no default location), and `--key-password-env NAME` names the variable that holds the key's password; see `--help` for `--repo` and `--out`. Keep the private key outside the repo, back it up and never commit it.

## The CLI

With the app open, or `node apps/daemon/src/bin.ts` running:

```bash
node apps/cli/src/bin.ts project add demo ~/code/demo
node apps/cli/src/bin.ts chat demo "what does this project do?"
```

When a message changed files, the app shows what changed, with the diff and Undo; the CLI prints `tandem undo <checkpoint>`.

Set `TANDEM_MODEL` (default `anthropic:claude-sonnet-5-5`) to use `openai:`, `google:` or `openai-compatible:` models; the last one also needs `TANDEM_BASE_URL`.

## License

Apache 2.0. Provider logos are trademarks of their owners.
