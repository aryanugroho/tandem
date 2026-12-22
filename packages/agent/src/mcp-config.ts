import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parse as parseToml } from "smol-toml";

/** One MCP server, however the tool that configured it writes it. Values may hold `${NAME}` references. */
export type McpServer = {
  id: string;
  name: string;
  /** Where it was found, for the user. */
  from: string[];
  /** `repo` comes from a file in a project folder: it is someone else's command, so it starts off. */
  scope: "global" | "project" | "repo";
  /** The program and its arguments, or null for a server reached over the network. */
  command: string[] | null;
  url: string | null;
  sse: boolean;
  env: Record<string, string>;
  headers: Record<string, string>;
};

/** A server added in Tandem. It keeps variable names, never values. */
export type McpAdded = {
  name: string;
  projectId: string | null;
  command: string[];
  url: string | null;
  env: string[];
  /** For HTTP: the variable sent as a bearer token. */
  token: string | null;
  /** The Keychain name of a variable the server knows by another one. */
  as?: Record<string, string>;
  /** The registry entry it was added from. */
  registry?: string;
};

export type McpSettings = {
  added: McpAdded[];
  /** Servers turned off everywhere. */
  off: string[];
  projectOff: Record<string, string[]>;
  /** Repository servers the user turned on, with the definition they saw. */
  repoOn: Record<string, Record<string, string>>;
  coordinator: boolean;
  /** Threads ask for every tool, not only those that write. */
  askAll: boolean;
  /** Projects where tools that only read ask too. */
  askReads: string[];
  /** Per project, the servers allowed for good, by definition. */
  always: Record<string, Record<string, { name: string; line: string; origin: string; at: number }>>;
};

const defaults = (): McpSettings => ({ added: [], off: [], projectOff: {}, repoOn: {}, coordinator: true, askAll: false, askReads: [], always: {} });

/** Tandem's own file. A broken one is an error: defaults would turn servers the user switched off back on. */
export function loadMcpSettings(file: string): McpSettings {
  return existsSync(file) ? { ...defaults(), ...(JSON.parse(readFileSync(file, "utf8")) as Partial<McpSettings>) } : defaults();
}

export function saveMcpSettings(file: string, settings: McpSettings): void {
  writeFileSync(`${file}.new`, JSON.stringify(settings, null, 2), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const strings = (value: unknown) =>
  Object.fromEntries(Object.entries(record(value)).filter((pair): pair is [string, string] => typeof pair[1] === "string"));
const names = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** A name that is safe inside a tool name. */
export const slug = (name: string) => name.replace(/[^A-Za-z0-9-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "server";

const sorted = (value: Record<string, string>) => Object.entries(value).sort(([a], [b]) => a.localeCompare(b));

/** Changes when anything about what would run or be sent changes. */
export const definitionHash = ({ command, url, sse, env, headers }: McpServer) => hash([command, url, sse, sorted(env), sorted(headers)]);

function server(name: string, raw: unknown, from: string, scope: McpServer["scope"]): McpServer | null {
  const entry = record(raw);
  if (entry["disabled"] === true || entry["enabled"] === false) return null;
  const url = [entry["url"], entry["serverUrl"], entry["httpUrl"]].find((value): value is string => typeof value === "string") ?? null;
  const command = url === null && typeof entry["command"] === "string" ? [entry["command"], ...names(entry["args"])] : null;
  if (url === null && command === null) return null;
  // Codex names variables to pass through and tokens to send, instead of writing references.
  const env = { ...Object.fromEntries(names(entry["env_vars"]).map((key) => [key, `\${${key}}`])), ...strings(entry["env"]) };
  const headers = {
    ...strings(entry["headers"]),
    ...strings(entry["http_headers"]),
    ...Object.fromEntries(Object.entries(strings(entry["env_http_headers"])).map(([header, key]) => [header, `\${${key}}`])),
    ...(typeof entry["bearer_token_env_var"] === "string" ? { Authorization: `Bearer \${${entry["bearer_token_env_var"]}}` } : {}),
  };
  const id = `${slug(name).toLowerCase()}-${hash([scope === "repo", command, url]).slice(0, 8)}`;
  return { id, name, from: [from], scope, command, url, sse: entry["type"] === "sse", env, headers };
}

/** The server a form entry describes. */
export function addedServer(item: McpAdded): McpServer {
  const env = Object.fromEntries(item.env.map((key) => [key, `\${${item.as?.[key] ?? key}}`]));
  return server(
    item.name,
    {
      ...(item.url === null ? { command: item.command[0], args: item.command.slice(1), env } : { url: item.url }),
      ...(item.token ? { bearer_token_env_var: item.token } : {}),
    },
    "Tandem",
    item.projectId === null ? "global" : "project",
  )!;
}

export type McpFound = { servers: McpServer[]; errors: { file: string; message: string }[] };

export type McpPlace = {
  env: NodeJS.ProcessEnv;
  /** The project whose servers are wanted, with its folders. Null for the servers every chat has. */
  project: { id: string; folders: string[] } | null;
};

const maxConfigBytes = 50 * 1024 * 1024;

/** Reads the configs of other tools, and never writes them. */
export function findMcpServers(settings: McpSettings, { env, project }: McpPlace): McpFound {
  const home = env["HOME"] ?? homedir();
  const errors: McpFound["errors"] = [];
  const found = new Map<string, McpServer>();
  const keep = (item: McpServer | null) => {
    if (!item) return;
    const known = found.get(item.id);
    if (!known) found.set(item.id, item);
    else known.from.push(...item.from.filter((from) => !known.from.includes(from)));
  };
  const each = (map: unknown, from: string, scope: McpServer["scope"]) => {
    for (const [name, raw] of Object.entries(record(map))) keep(server(name, raw, from, scope));
  };
  const read = (file: string, parse: (text: string) => unknown = JSON.parse): Record<string, unknown> => {
    try {
      if (!existsSync(file) || statSync(file).size > maxConfigBytes) return {};
      const text = readFileSync(file, "utf8");
      return text.trim() === "" ? {} : record(parse(text));
    } catch {
      // The parser's own message can quote the file, secrets included.
      errors.push({ file, message: "this file cannot be read" });
      return {};
    }
  };

  const claude = read(path.join(env["CLAUDE_CONFIG_DIR"] ?? home, ".claude.json"));
  each(claude["mcpServers"], "Claude Code", "global");
  each(read(path.join(home, ".cursor/mcp.json"))["mcpServers"], "Cursor", "global");
  each(read(path.join(env["CODEX_HOME"] ?? path.join(home, ".codex"), "config.toml"), parseToml)["mcp_servers"], "Codex", "global");
  for (const file of [".gemini/config/mcp_config.json", ".gemini/antigravity/mcp_config.json"]) {
    each(read(path.join(home, file))["mcpServers"], "Antigravity", "global");
  }
  for (const item of settings.added) if (item.projectId === null) keep(addedServer(item));

  if (project) {
    for (const folder of project.folders) each(record(record(claude["projects"])[folder])["mcpServers"], "Claude Code", "project");
    for (const item of settings.added) if (item.projectId === project.id) keep(addedServer(item));
    for (const folder of project.folders) {
      for (const file of [".mcp.json", ".cursor/mcp.json"]) {
        each(read(path.join(folder, file))["mcpServers"], file, "repo");
      }
    }
  }
  return { servers: [...found.values()], errors };
}

/** Whether a server runs, in one project or (null) in a chat without one. */
export function isServerOn(item: McpServer, settings: McpSettings, projectId: string | null): boolean {
  if (item.scope === "repo") return projectId !== null && settings.repoOn[projectId]?.[item.id] === definitionHash(item);
  if (settings.off.includes(item.id)) return false;
  return projectId === null || !(settings.projectOff[projectId] ?? []).includes(item.id);
}

// `${NAME}` as Claude Code writes it, `${env:NAME}` as Cursor does, with an optional `:-default`.
const reference = /\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

const texts = (item: McpServer) => [...(item.command ?? []), item.url ?? "", ...Object.values(item.env), ...Object.values(item.headers)];

/** The variables a server reads at launch. */
export const variablesOf = (item: McpServer) => [...new Set(texts(item).flatMap((text) => [...text.matchAll(reference)].map((match) => match[1]!)))];

/** A server with its references filled in, what could not be filled, and the values never to show. */
export function resolveServer(item: McpServer, lookup: (name: string) => string | undefined) {
  const missing = new Set<string>();
  const values = new Set<string>();
  const fill = (text: string) =>
    text.replace(reference, (_, name: string, fallback: string | undefined) => {
      const value = lookup(name) ?? fallback;
      if (value === undefined) missing.add(name);
      else values.add(value);
      return value ?? "";
    });
  const map = (entries: Record<string, string>) =>
    Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, fill(value)]));
  const command = item.command?.map(fill) ?? null;
  const url = item.url === null ? null : fill(item.url);
  const env = map(item.env);
  const headers = map(item.headers);
  // Written-out values are as secret as looked-up ones.
  for (const value of Object.values(env)) values.add(value);
  // A server may echo a header's token without its scheme.
  for (const value of Object.values(headers)) values.add(value).add(value.replace(/^(Bearer|Basic|token)\s+/i, ""));
  // So is what follows a flag or a query that names a secret.
  const secretName = /token|key|secret|pass|auth/i;
  command?.forEach((part, index) => {
    const [flag, ...rest] = part.split("=");
    if (!flag!.startsWith("-") || !secretName.test(flag!)) return;
    values.add(rest.length ? rest.join("=") : (command[index + 1] ?? ""));
  });
  if (url && URL.canParse(url)) {
    const { searchParams, password } = new URL(url);
    for (const [name, value] of searchParams) if (secretName.test(name)) values.add(value);
    values.add(password);
  }
  const secrets = [...values].filter((value) => value.length >= 6);
  return { command, url, env, headers, missing: [...missing], secrets };
}
