import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { defaultRoots } from "@tandem/importers";
import path from "node:path";
import { type McpServer, serverKey } from "@tandem/agent";
import type { ModelProvider } from "@tandem/core";
import { type ProviderName, resolveModel, type Run, runFile } from "@tandem/providers";
import { openStore } from "@tandem/store";
import { loadAgentSettings } from "./agents.ts";
import { type AppOptions, createApp } from "./app.ts";
import { createMcpService } from "./mcp.ts";
import { sealedRun } from "./sealed.ts";
import { keychainKeep, keychainTokens, mcpSecret, saveMcpSecret } from "./mcp-keychain.ts";
import { openPage } from "./open.ts";
import { createBot } from "./bot.ts";
import { createPermissions } from "./permissions.ts";
import { createQuota } from "./quota.ts";
import { createProviderService, localURL } from "./providers.ts";
import { createApiServer } from "./server.ts";
import { adoptSettings, chooseStorage, chosenStorage, openStorage } from "./storage.ts";

export const defaultModel = "anthropic:claude-sonnet-5-5";

export function defaultPaths(env: NodeJS.ProcessEnv = process.env) {
  const dataDirectory = env["TANDEM_DATA"] ?? path.join(homedir(), "Library", "Application Support", "Tandem");
  const workspaceRoot = chosenStorage(dataDirectory);
  // Tandem's own files are not in a folder the user keeps, and nothing is put in theirs.
  return { dataDirectory, storageRoot: env["TANDEM_STORAGE"] ?? `${dataDirectory} Files`, ...(workspaceRoot ? { workspaceRoot } : {}) };
}

export type StartOptions = ReturnType<typeof defaultPaths> & {
  provider?: (model?: string) => ModelProvider;
  /** How the Keychain is reached, how providers are asked and which environment holds keys. Only tests replace them. */
  keychain?: Run;
  fetch?: typeof fetch;
  /** Trims video in place of macOS's own converter. Only tests replace it. */
  converter?: string;
  env?: NodeJS.ProcessEnv;
  /** Where API keys come from; the Keychain when not given. */
  key?: (provider: ProviderName) => string | undefined;
  /** Web origins allowed besides the desktop app. The token is still required. */
  origins?: string[];
  open?: AppOptions["open"];
  show?: AppOptions["show"];
  runtimes?: AppOptions["runtimes"];
  /** Beside the data folder, not inside it: agents may not touch that one. */
  agentHomes?: string;
  /** The home folder whose tool configs are scanned for MCP servers. Tests give their own. */
  userHome?: string;
  /** A Keychain value for an MCP server. Only tests replace it. */
  secret?: (name: string) => string | undefined;
  /** Opens a sign-in page. Only tests replace it. */
  browse?: (url: string) => unknown;
  /** How often jobs that came due are started, in milliseconds. */
  jobsEvery?: number;
  /** The time, in milliseconds. Only tests replace it. */
  clock?: () => number;
  /** Reads GitHub for PR autofix. Only tests replace it. */
  gh?: AppOptions["gh"];
  install?: AppOptions["install"];
  /** Gets an agent's sign-in token through the browser. Only tests replace it. */
  setupToken?: AppOptions["setupToken"];
  versions?: AppOptions["versions"];
};

/** Starts on a free loopback port with a fresh token for this launch. */
export async function start(options: StartOptions) {
  const { dataDirectory, storageRoot, workspaceRoot } = options;
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  chmodSync(dataDirectory, 0o700);
  const store = openStore(path.join(dataDirectory, "tandem.db"));
  // What belongs to the user rather than to this Mac goes in a hidden folder inside the folder they keep their work in, so a
  // backup or a new laptop starts as before. Secrets are not among it: those stay in the Keychain.
  const settings = workspaceRoot ? adoptSettings(dataDirectory, path.join(workspaceRoot, ".tandem")) : dataDirectory;
  const agentsFile = path.join(settings, "agents.json");
  const model = () => loadAgentSettings(agentsFile).model ?? process.env["TANDEM_MODEL"] ?? defaultModel;
  const baseURL = process.env["TANDEM_BASE_URL"] ?? localURL;
  // Every value goes into the Keychain sealed. With a data folder of another place the key is another one, so the real items are left as they are.
  const reseal = options.keychain !== undefined || dataDirectory === defaultPaths({}).dataDirectory;
  const keychain = sealedRun(options.keychain ?? runFile, path.join(dataDirectory, "keychain.key"), reseal);
  const providers = createProviderService({
    env: options.env ?? process.env,
    run: keychain,
    baseURL,
    fetch: options.fetch ?? fetch,
  });
  const provider = options.provider ?? ((chosen = model()) => resolveModel(chosen, { baseURL, key: options.key ?? providers.key, ...(options.fetch ? { fetch: options.fetch } : {}) }));
  const permissions = createPermissions({
    file: path.join(settings, "permissions.json"),
    store,
  });
  const token = randomBytes(32).toString("hex");
  const open = { ...(options.open ? { open: options.open } : {}), ...(options.show ? { show: options.show } : {}) };
  const agents = options.runtimes ? { runtimes: options.runtimes } : {};
  const agentHomes = options.agentHomes ?? `${dataDirectory} Agents`;
  // Agents cannot read or change the settings, or they could widen their own permissions.
  const denied = [dataDirectory, agentHomes, ...(settings === dataDirectory ? [] : [settings])];
  const storage = openStorage(storageRoot);
  const env = options.userHome ? { PATH: process.env["PATH"], HOME: options.userHome } : process.env;
  // A test that stands in for the Keychain never reaches the real one, sign-ins included.
  const vault = options.keychain || !options.secret ? keychain : undefined;
  const signIns = vault ? { oauth: (server: McpServer) => keychainKeep(vault, serverKey(server)) } : {};
  const host = { home: path.join(agentHomes, "mcp"), denied, // Only accounts made for MCP: a server's config can never name one of Tandem's model keys.
  secret: options.secret ?? ((name: string) => mcpSecret(vault!, name)), env, ...signIns };
  const mcp = createMcpService({ file: path.join(settings, "mcp.json"), host, store, storageRoot: storage, browse: options.browse ?? openPage, fetch: options.fetch ?? fetch, ...(vault ? { saveSecret: (name: string, value: string) => saveMcpSecret(vault, name, value) } : {}) });
  const handle = createApp({ store, storageRoot: storage, workspaceRoot, chooseStorage: (folder) => chooseStorage(dataDirectory, folder, [dataDirectory, agentHomes, storage]), browse: options.browse ?? openPage, importRoots: defaultRoots(options.userHome ?? homedir()), denied, agentHomes, provider, model, mcp, agentsFile, providers, permissions, ...(options.fetch ? { fetch: options.fetch } : {}), ...(options.converter ? { converter: options.converter } : {}), bot: createBot(path.join(dataDirectory, "bot.json")), ...(options.clock ? { clock: options.clock } : {}), ...(options.gh ? { gh: options.gh } : {}), ...(options.install ? { install: options.install } : {}), ...(options.versions ? { versions: options.versions } : {}), quota: createQuota(store, permissions), ...(vault ? { tokens: keychainTokens(vault) } : {}), ...(options.setupToken ? { setupToken: options.setupToken } : {}), customFile: path.join(settings, "custom-agents.json"), secret: host.secret, ...open, ...agents });
  // Unref'd: only the server keeps the daemon alive.
  const timer = setInterval(() => {
    try {
      handle.tick();
    } catch {
      // shortcut: a bad tick is dropped and the next one looks again; show it in the UI when jobs get a log.
    }
  }, options.jobsEvery ?? 30_000).unref();
  const server = createApiServer({ token, allowedOrigins: ["tauri://localhost", ...(options.origins ?? [])], handle });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  // Clients of this user find the daemon here. The file is readable by the owner only.
  // shortcut: a second daemon on the same data directory overwrites it (the app itself runs once); add a lock
  // when something else starts daemons.
  const info = path.join(dataDirectory, "daemon.json");
  rmSync(info, { force: true });
  writeFileSync(info, JSON.stringify({ port, token }), { mode: 0o600 });
  const stop = async () => {
    clearInterval(timer);
    rmSync(info, { force: true });
    server.close();
    const closed = once(server, "close");
    // shortcut: a turn that ignores the abort is left after 2 s, within the shell's 3 s before it kills.
    await Promise.race([handle.stop(), delay(2000, undefined, { ref: false })]);
    server.closeAllConnections();
    await closed;
    store.close();
  };
  return { port, token, info, stop };
}
