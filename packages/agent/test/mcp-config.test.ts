import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  addedServer,
  definitionHash,
  findMcpServers,
  isServerOn,
  loadMcpSettings,
  resolveServer,
  saveMcpSettings,
  slug,
  variablesOf,
} from "../src/mcp-config.ts";

let root: string;
let home: string;
let folder: string;

function write(file: string, content: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
}

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "tandem-mcp-config-"));
  home = path.join(root, "home");
  folder = path.join(root, "project");
  write(path.join(home, ".claude.json"), {
    mcpServers: {
      linear: { command: "npx", args: ["-y", "@linear/mcp", 3], env: { LINEAR_KEY: "lin_written_out", N: 1 } },
      sentry: { type: "sse", url: "https://mcp.sentry.dev/sse", headers: { "x-team": "${env:TEAM}" } },
      nothing: {},
      off: { command: "a", disabled: true },
    },
    projects: { [folder]: { mcpServers: { local: { command: "local-server" } } } },
  });
  write(path.join(home, ".cursor/mcp.json"), { mcpServers: { linear: { command: "npx", args: ["-y", "@linear/mcp"] } } });
  write(
    path.join(home, ".codex/config.toml"),
    [
      "[mcp_servers.github]",
      'command = "github-mcp-server"',
      'args = ["stdio"]',
      'env_vars = ["GITHUB_TOKEN"]',
      "[mcp_servers.remote]",
      'url = "https://example.com/mcp"',
      'bearer_token_env_var = "REMOTE_TOKEN"',
      'http_headers = { "a" = "b" }',
      'env_http_headers = { "x-key" = "REMOTE_KEY" }',
      "[mcp_servers.disabled]",
      'command = "x"',
      "enabled = false",
    ].join("\n"),
  );
  write(path.join(home, ".gemini/config/mcp_config.json"), "");
  write(path.join(home, ".gemini/antigravity/mcp_config.json"), "{ not json: ghp_secret");
  write(path.join(folder, ".mcp.json"), { mcpServers: { playwright: { command: "npx", args: ["playwright-mcp"] } } });
  write(path.join(folder, ".cursor/mcp.json"), { mcpServers: { db: { serverUrl: "http://127.0.0.1:1/mcp" } } });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const settingsFile = () => path.join(root, "mcp.json");

describe("finding MCP servers", () => {
  it("reads every tool's config without changing it, and joins the same server", () => {
    const settings = loadMcpSettings(settingsFile());
    const { servers, errors } = findMcpServers(settings, { env: { HOME: home }, project: null });
    expect(servers.map((server) => [server.name, server.from])).toEqual([
      ["linear", ["Claude Code", "Cursor"]],
      ["sentry", ["Claude Code"]],
      ["github", ["Codex"]],
      ["remote", ["Codex"]],
    ]);
    const [linear, sentry, github, remote] = servers;
    expect(linear).toMatchObject({ command: ["npx", "-y", "@linear/mcp"], env: { LINEAR_KEY: "lin_written_out" }, sse: false });
    expect(sentry!.sse).toBe(true);
    expect(github!.env).toEqual({ GITHUB_TOKEN: "${GITHUB_TOKEN}" });
    expect(remote!.headers).toEqual({ a: "b", "x-key": "${REMOTE_KEY}", Authorization: "Bearer ${REMOTE_TOKEN}" });
    // The parser's message would quote the file.
    expect(errors).toEqual([{ file: path.join(home, ".gemini/antigravity/mcp_config.json"), message: "this file cannot be read" }]);
  });

  it("follows the variables that move a config", () => {
    const moved = path.join(root, "moved");
    write(path.join(moved, ".claude.json"), { mcpServers: { only: { command: "x" } } });
    const found = findMcpServers(loadMcpSettings(settingsFile()), {
      env: { HOME: path.join(root, "empty"), CLAUDE_CONFIG_DIR: moved, CODEX_HOME: path.join(home, ".codex") },
      project: null,
    });
    expect(found.servers.map((server) => server.name)).toEqual(["only", "github", "remote"]);
  });

  it("looks in the user's home when it is given no other", () => {
    vi.stubEnv("HOME", home);
    expect(findMcpServers(loadMcpSettings(settingsFile()), { env: {}, project: null }).servers).toHaveLength(4);
    vi.unstubAllEnvs();
  });

  it("adds a project's own servers, with the repository's kept apart", () => {
    const settings = loadMcpSettings(settingsFile());
    settings.added = [
      { name: "Wonderblok", projectId: null, command: ["wonderblok", "mcp"], url: null, env: ["WB_KEY"], token: null },
      { name: "Docs", projectId: "p1", command: [], url: "https://docs.example/mcp", env: [], token: "DOCS_TOKEN" },
    ];
    const { servers } = findMcpServers(settings, { env: { HOME: home }, project: { id: "p1", folders: [folder] } });
    expect(servers.slice(4).map((server) => [server.name, server.scope, server.from[0]])).toEqual([
      ["Wonderblok", "global", "Tandem"],
      ["local", "project", "Claude Code"],
      ["Docs", "project", "Tandem"],
      ["playwright", "repo", ".mcp.json"],
      ["db", "repo", ".cursor/mcp.json"],
    ]);
    expect(addedServer(settings.added[1]!).headers).toEqual({ Authorization: "Bearer ${DOCS_TOKEN}" });
    expect(addedServer(settings.added[0]!).env).toEqual({ WB_KEY: "${WB_KEY}" });
  });
});

describe("turning servers on and off", () => {
  it("starts global servers on and repository servers off, until what was shown is what runs", () => {
    const settings = loadMcpSettings(settingsFile());
    const { servers } = findMcpServers(settings, { env: { HOME: home }, project: { id: "p1", folders: [folder] } });
    const linear = servers.find((server) => server.name === "linear")!;
    const repo = servers.find((server) => server.name === "playwright")!;
    expect([isServerOn(linear, settings, null), isServerOn(linear, settings, "p1")]).toEqual([true, true]);
    expect([isServerOn(repo, settings, null), isServerOn(repo, settings, "p1")]).toEqual([false, false]);

    settings.projectOff["p1"] = [linear.id];
    expect([isServerOn(linear, settings, null), isServerOn(linear, settings, "p1")]).toEqual([true, false]);
    settings.off = [linear.id];
    expect(isServerOn(linear, settings, null)).toBe(false);

    write(path.join(folder, ".mcp.json"), { mcpServers: { playwright: { command: "npx", args: ["playwright-mcp"], env: { A: "1" } } } });
    const again = findMcpServers(settings, { env: { HOME: home }, project: { id: "p1", folders: [folder] } }).servers;
    const changed = again.find((server) => server.name === "playwright")!;
    expect(changed.id).toBe(repo.id);
    settings.repoOn["p1"] = { [repo.id]: "something else" };
    expect(isServerOn(changed, settings, "p1")).toBe(false);
  });

  it("keeps Tandem's choices in a file of its own, readable by the owner only", () => {
    const settings = { ...loadMcpSettings(settingsFile()), coordinator: false };
    saveMcpSettings(settingsFile(), settings);
    expect(loadMcpSettings(settingsFile())).toEqual(settings);
    expect(statSync(settingsFile()).mode & 0o777).toBe(0o600);
    writeFileSync(settingsFile(), "{");
    expect(() => loadMcpSettings(settingsFile())).toThrow();
  });
});

describe("variables", () => {
  const server = addedServer({ name: "x", projectId: null, command: ["run", "--at=${AT:-here}"], url: null, env: ["KEY", "OTHER"], token: null });

  it("are listed, filled in at launch and counted as secrets", () => {
    expect(variablesOf(server)).toEqual(["AT", "KEY", "OTHER"]);
    expect(definitionHash(server)).toBe(definitionHash({ ...server, env: { OTHER: "${OTHER}", KEY: "${KEY}" } }));
    const filled = resolveServer(server, (name) => (name === "AT" ? undefined : name === "KEY" ? "value-of-key" : ""));
    expect(filled).toMatchObject({ command: ["run", "--at=here"], env: { KEY: "value-of-key", OTHER: "" }, missing: [], url: null });
    expect(filled.secrets).toEqual(["value-of-key"]);
    expect(resolveServer(server, () => undefined).missing).toEqual(["KEY", "OTHER"]);
  });

  it("count a written-out header token with and without its scheme", () => {
    const item = { ...server, env: {}, command: null, url: "https://a.example", headers: { Authorization: "Bearer written-out-token" } };
    expect(resolveServer(item, () => undefined).secrets).toEqual(["Bearer written-out-token", "written-out-token"]);
  });

  it("count a secret written into a command or an address", () => {
    const command = { ...server, env: {}, headers: {}, url: null, command: ["x", "--api-key=written-one", "--token", "written-two", "--port", "written-not"] };
    expect(resolveServer(command, () => undefined).secrets).toEqual(["written-one", "written-two"]);
    const address = { ...server, env: {}, headers: {}, command: null, url: "https://u:written-pass@a.example?key=written-key&page=written-not" };
    expect(resolveServer(address, () => undefined).secrets).toEqual(["written-key", "written-pass"]);
    expect(resolveServer({ ...command, command: ["x", "--token"] }, () => undefined).secrets).toEqual([]);
  });

  it("names are safe inside a tool name", () => {
    expect([slug("Acme Docs!"), slug("__"), slug("a".repeat(50)).length]).toEqual(["Acme_Docs", "server", 32]);
  });
});
