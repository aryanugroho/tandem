# Tandem

A local-first, open-source agentic development environment built around one persistent coordinator per project. macOS only for now.

**Status:** early development. Not usable yet.

## Develop

Needs Node 26 or newer.

```bash
npx pnpm@12 install
npx pnpm@12 check
npx pnpm@12 e2e
```

`check` runs the type checker and all tests with a 100% coverage gate. `e2e` starts the real daemon and CLI against a stand-in model; run it before merging.

## Try it

Start the daemon, then use the CLI from another terminal. You need your own provider API key.

```bash
node apps/daemon/src/bin.ts
```

```bash
node apps/cli/src/bin.ts key set anthropic
node apps/cli/src/bin.ts project add demo ~/code/demo
node apps/cli/src/bin.ts chat demo "what does this project do?"
```

Set `TANDEM_MODEL` (default `anthropic:claude-sonnet-5-5`) to use `openai:`, `google:` or `openai-compatible:` models; the last one also needs `TANDEM_BASE_URL`.

## License

Apache 2.0. Provider logos are trademarks of their owners.
