import {
  addedServer,
  canSignIn,
  connectMcp,
  definitionHash,
  findMcpServers,
  isServerOn,
  loadMcpSettings,
  type McpAdded,
  type McpHost,
  type McpServer,
  type McpSettings,
  type McpToolInfo,
  openMcp,
  resolveServer,
  saveMcpSettings,
  serverKey,
  signInMcp,
  variablesOf,
} from "@tandem/agent";
import type { Store } from "@tandem/store";
import { redact, showCommand } from "@tandem/tools";
import { type CatalogEntry, createCatalog, identityOf, isSetUp, picks } from "./catalog.ts";
import { secretShape } from "./mcp-keychain.ts";
import { HttpError } from "./server.ts";

export type McpStatus = "connected" | "failed" | "sign-in" | "off" | "unknown";

/** One server as settings show it. It never carries a value from its environment or headers. */
export type McpItem = {
  id: string;
  name: string;
  from: string[];
  scope: McpServer["scope"];
  /** The exact command or address. */
  line: string;
  on: boolean;
  /** A global server switched off for every project. */
  offEverywhere: boolean;
  /** Projects where it is turned off. */
  offIn: string[];
  /** A repository server whose definition changed after the user turned it on. */
  changed: boolean;
  /** Variables it reads, and those of them nobody has set. */
  reads: string[];
  missing: string[];
  status: McpStatus;
  /** Whether Tandem holds a sign-in for it. Null where signing in does not apply. */
  signIn: "in" | "out" | null;
  tools: { name: string; writes: boolean }[];
  error: string;
  removable: boolean;
};

export type McpList = {
  servers: McpItem[];
  errors: { file: string; message: string }[];
  coordinator: boolean;
  askAll: boolean;
  askReads: boolean;
};

type Seen = { status: McpStatus; tools: McpItem["tools"]; error: string };

const variable = /^[A-Za-z_]\w{0,63}$/;

/** Splits a typed command into arguments. Quotes group; nothing else is interpreted. */
const argumentsOf = (line: string) => [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? match[3]!);

/** An address without the parts that often carry a key. */
function shownUrl(value: string): string {
  try {
    const address = new URL(value);
    return `${address.origin}${address.pathname}${address.search || address.username ? " (rest hidden)" : ""}`;
  } catch {
    return value;
  }
}

/** A server typed into the add form, checked. */
function fromForm(body: Record<string, unknown>): McpAdded {
  const string = (key: string) => (typeof body[key] === "string" ? (body[key] as string).trim() : "");
  const name = string("name");
  if (name === "" || name.length > 60) throw new HttpError(400, "give the server a name of up to 60 characters");
  const env = Array.isArray(body["env"]) ? body["env"].map(String).map((key) => key.trim()).filter(Boolean) : [];
  const token = string("token") || null;
  if (![...env, ...(token ? [token] : [])].every((key) => variable.test(key))) {
    throw new HttpError(400, "variable names have letters, digits and underscores; the values stay in the Keychain");
  }
  const url = string("url") || null;
  const command = url ? [] : argumentsOf(string("command"));
  if (!url && command.length === 0) throw new HttpError(400, "give a command or an address");
  if (url && !/^https?:\/\//.test(url)) throw new HttpError(400, "the address must start with https:// or http://");
  const line = url ?? command.join(" ");
  if (redact(line) !== line) throw new HttpError(400, "this looks like it holds a secret; keep it in the Keychain and name it as a variable");
  return { name, projectId: typeof body["projectId"] === "string" ? body["projectId"] : null, command, url, env, token };
}

type Options = {
  file: string;
  host: McpHost;
  store: Store;
  storageRoot: string;
  browse?: (url: string) => unknown;
  /** Reaches the MCP Registry. */
  fetch: typeof fetch;
  /** Keeps a key pasted in the review. Absent, there is no Keychain to write. */
  saveSecret?: (name: string, value: string) => void;
};

export function createMcpService({ file, host, store, storageRoot, browse, fetch: send, saveSecret }: Options) {
  const catalog = createCatalog(send);
  // What the last connection to each definition showed. Gone with the daemon.
  const seen = new Map<string, Seen>();
  // Tool lists kept so a server starts only when it is used.
  const cache = new Map<string, McpToolInfo[]>();
  const load = () => loadMcpSettings(file);
  const projectOf = (projectId: string | null) => {
    if (projectId === null) return null;
    const project = store.project(projectId);
    if (!project) throw new HttpError(404, "unknown project");
    return { id: projectId, folders: project.folders.map((folder) => folder.path) };
  };
  const find = (settings: McpSettings, projectId: string | null) =>
    findMcpServers(settings, { env: host.env, project: projectOf(projectId) });
  const foldersOf = (projectId: string | null) => projectOf(projectId)?.folders ?? [storageRoot];
  const tools = (list: { name: string; writes: boolean }[]) => list.map(({ name, writes }) => ({ name, writes }));

  /** The command or address as it may be shown. */
  const lineOf = (server: McpServer, secrets: string[] = resolveServer(server, host.secret).secrets) =>
    redact(server.command ? showCommand(server.command) : shownUrl(server.url!), secrets);

  const keepOf = (server: McpServer) => (canSignIn(server) ? host.oauth?.(server) : undefined);
  /** What was seen of a server that has been signed in or out is no longer true. */
  const forgotten = (server: McpServer) => {
    seen.delete(serverKey(server));
    cache.delete(serverKey(server));
  };

  function item(server: McpServer, settings: McpSettings, projectId: string | null): McpItem {
    const on = isServerOn(server, settings, projectId);
    const { missing, secrets } = resolveServer(server, (name) => host.secret(name) ?? (server.scope === "repo" ? undefined : host.env[name]));
    const last = seen.get(serverKey(server));
    const before = projectId === null ? undefined : settings.repoOn[projectId]?.[server.id];
    return {
      id: server.id,
      name: server.name,
      from: server.from,
      scope: server.scope,
      line: lineOf(server, secrets),
      on,
      offEverywhere: server.scope !== "repo" && settings.off.includes(server.id),
      offIn: Object.entries(settings.projectOff).flatMap(([id, off]) => (off.includes(server.id) ? [id] : [])),
      changed: before !== undefined && before !== definitionHash(server),
      reads: variablesOf(server),
      missing,
      status: on ? (last?.status ?? "unknown") : "off",
      signIn: keepOf(server) ? (keepOf(server)!.read().tokens ? "in" : "out") : null,
      tools: last?.tools ?? [],
      error: on ? (last?.error ?? "") : "",
      removable: server.from.includes("Tandem"),
    };
  }

  function list(projectId: string | null): McpList {
    const settings = load();
    const { servers, errors } = find(settings, projectId);
    return {
      servers: servers.map((server) => item(server, settings, projectId)),
      errors,
      coordinator: settings.coordinator,
      askAll: settings.askAll,
      askReads: projectId !== null && settings.askReads.includes(projectId),
    };
  }

  const change = (edit: (settings: McpSettings) => void) => {
    const settings = load();
    edit(settings);
    saveMcpSettings(file, settings);
  };
  const without = (values: string[] | undefined, value: string, add: boolean) => [
    ...(values ?? []).filter((other) => other !== value),
    ...(add ? [value] : []),
  ];

  async function tryServer(server: McpServer, projectId: string | null, signal: AbortSignal, using: McpHost = host): Promise<Seen> {
    try {
      const connection = await connectMcp(server, { host: using, folders: foldersOf(projectId), signal });
      await connection.close();
      cache.set(serverKey(server), connection.tools);
      return { status: "connected", tools: tools(connection.tools), error: "" };
    } catch (error) {
      cache.delete(serverKey(server));
      const failed = error as Error & { signIn?: boolean };
      return { status: failed.signIn ? "sign-in" : "failed", tools: [], error: failed.message };
    }
  }

  /** Every server of the user's own, to tell which entries they already have. A repository's are not theirs. */
  const own = (settings: McpSettings, projectId: string | null) => [
    ...find(settings, projectId).servers.filter((server) => server.scope !== "repo"),
    ...(projectId === null ? settings.added.map(addedServer) : []),
  ];

  const described = (entry: CatalogEntry, servers: McpServer[]) => ({
    name: entry.name,
    about: entry.about,
    supported: entry.options.length > 0,
    added: entry.options.some((option) => isSetUp(servers, identityOf(option))),
  });

  /** A reviewed entry as the server it would add, with the keys pasted for it. */
  async function reviewed(body: Record<string, unknown>, projectId: string | null, signal: AbortSignal) {
    const entry = await catalog.entry(String(body["name"]), String(body["version"]), signal);
    const option = entry.options.find((each) => each.kind === body["kind"]);
    if (!option || (option.url ?? option.command.join(" ")) !== body["line"]) throw new HttpError(409, "this entry changed; open the review again");
    const values = (body["values"] ?? {}) as Record<string, unknown>;
    const reuse = Array.isArray(body["reuse"]) ? body["reuse"] : [];
    const pasted = new Map<string, string>();
    const used = option.keys.filter(({ env, name, required }) => {
      const value = values[env];
      if (typeof value === "string" && value !== "") {
        if (!secretShape.test(value)) throw new HttpError(400, `${env} cannot hold spaces, quotes or backslashes`);
        pasted.set(name, value);
        return true;
      }
      // A key saved for another server is sent only when the user says so.
      if (reuse.includes(env) && host.secret(name) !== undefined) return true;
      if (required) throw new HttpError(400, `this server needs ${env}`);
      return false;
    });
    const local = option.kind === "local";
    const added: McpAdded = {
      name: entry.title,
      projectId,
      command: option.command,
      url: option.url,
      env: local ? used.map((key) => key.env) : [],
      as: local ? Object.fromEntries(used.map((key) => [key.env, key.name])) : {},
      token: local ? null : (used[0]?.name ?? null),
      registry: entry.name,
    };
    return { added, pasted, identity: identityOf(option) };
  }

  const projectIn = (body: Record<string, unknown>) => (typeof body["projectId"] === "string" ? body["projectId"] : null);

  return {
    list,

    /** Servers allowed for good, for the saved rules page. */
    always: () =>
      Object.entries(load().always).flatMap(([projectId, servers]) => {
        const project = store.project(projectId);
        return project ? Object.entries(servers).map(([key, rule]) => ({ projectId, project: project.name, key, ...rule })) : [];
      }),

    forget(projectId: string, key: string): boolean {
      const { always } = load();
      // Own properties only: an id such as "__proto__" would reach every object.
      const known = Object.hasOwn(always, projectId) && Object.hasOwn(always[projectId]!, key);
      if (known) change((settings) => delete settings.always[projectId]![key]);
      return known;
    },

    /** The changes settings can ask for. */
    async change(action: string, body: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
      const projectId = projectIn(body);
      projectOf(projectId);
      switch (action) {
        case "toggle": {
          const on = body["on"] === true;
          const server = find(load(), projectId).servers.find((candidate) => candidate.id === body["id"]);
          if (!server) throw new HttpError(404, "unknown server");
          change((settings) => {
            if (server.scope === "repo") {
              const chosen = { ...settings.repoOn[projectId!] };
              if (on) chosen[server.id] = definitionHash(server);
              else delete chosen[server.id];
              settings.repoOn[projectId!] = chosen;
            } else if (projectId === null) settings.off = without(settings.off, server.id, !on);
            else settings.projectOff[projectId] = without(settings.projectOff[projectId], server.id, !on);
          });
          return list(projectId);
        }
        case "settings":
          change((settings) => {
            if (typeof body["coordinator"] === "boolean") settings.coordinator = body["coordinator"];
            if (typeof body["askAll"] === "boolean") settings.askAll = body["askAll"];
            if (typeof body["askReads"] === "boolean" && projectId) settings.askReads = without(settings.askReads, projectId, body["askReads"]);
          });
          return list(projectId);
        case "add": {
          const added = fromForm(body);
          change((settings) => {
            if (settings.added.some((other) => other.name === added.name && other.projectId === added.projectId)) {
              throw new HttpError(400, "there is already a server with this name");
            }
            settings.added.push(added);
          });
          return list(projectId);
        }
        case "remove": {
          const server = find(load(), projectId).servers.find((candidate) => candidate.id === body["id"] && candidate.from.includes("Tandem"));
          if (!server) throw new HttpError(404, "only servers added in Tandem can be removed");
          change((settings) => {
            settings.added = settings.added.filter((other) => addedServer(other).id !== server.id);
            // What was kept off goes with it, unless another tool still has the server.
            if (server.from.length > 1) return;
            settings.off = without(settings.off, server.id, false);
            for (const id of Object.keys(settings.projectOff)) settings.projectOff[id] = without(settings.projectOff[id], server.id, false);
          });
          keepOf(server)?.clear();
          return list(projectId);
        }
        case "sign-in":
        case "sign-out": {
          const settings = load();
          const server = find(settings, projectId).servers.find((candidate) => candidate.id === body["id"]);
          const keep = server && keepOf(server);
          if (!server || !keep) throw new HttpError(404, "this server has no sign-in");
          if (action === "sign-out") {
            keep.clear();
            forgotten(server);
            return list(projectId);
          }
          // A repository's server that is off has not been looked at by the user.
          if (!isServerOn(server, settings, projectId)) throw new HttpError(409, "turn the server on first");
          const { url, secrets } = resolveServer(server, host.secret);
          await signInMcp({ url: url!, keep, browse: browse!, signal }).catch((error: Error) => {
            throw new HttpError(400, `could not sign in: ${redact(error.message, secrets)}`);
          });
          forgotten(server);
          seen.set(serverKey(server), await tryServer(server, projectId, signal));
          return list(projectId);
        }
        case "picks": {
          const settings = load();
          const servers = own(settings, null);
          return picks.map(({ name, title, about, category, brand, package: packageName, url }) => ({
            name,
            title,
            about,
            category,
            brand,
            added: settings.added.some((other) => other.registry === name) || isSetUp(servers, { url, package: packageName }),
          }));
        }
        case "search": {
          const query = String(body["query"] ?? "").trim().slice(0, 100);
          const servers = own(load(), null);
          return query ? (await catalog.search(query, signal)).map((entry) => described(entry, servers)) : [];
        }
        case "record": {
          const entry = await catalog.entry(String(body["name"]), "latest", signal);
          return {
            ...entry,
            options: entry.options.map(({ kind, command, url, keys }) => ({
              kind,
              line: url ?? command.join(" "),
              keys: keys.map((key) => ({ ...key, saved: host.secret(key.name) !== undefined })),
            })),
          };
        }
        case "try": {
          const { added, pasted } = await reviewed(body, projectId, signal);
          // The pasted keys are used from memory, so leaving the review keeps nothing.
          const using = { ...host, secret: (name: string) => pasted.get(name) ?? host.secret(name) };
          return tryServer(addedServer(added), projectId, signal, using);
        }
        case "install": {
          const { added, pasted, identity } = await reviewed(body, projectId, signal);
          const server = addedServer(added);
          const settings = load();
          const servers = own(settings, projectId);
          if (isSetUp(servers, identity) || servers.some((other) => other.id === server.id)) throw new HttpError(400, "you already have this server");
          if (settings.added.some((other) => other.name === added.name && other.projectId === projectId)) {
            throw new HttpError(400, "there is already a server with this name");
          }
          if (pasted.size && !saveSecret) throw new HttpError(500, "the Keychain is not available");
          for (const [name, value] of pasted) saveSecret!(name, value);
          change((settings) => {
            settings.added.push(added);
            // Nothing of it runs until the user turns it on.
            if (projectId === null) settings.off = without(settings.off, server.id, true);
            else settings.projectOff[projectId] = without(settings.projectOff[projectId], server.id, true);
          });
          return list(projectId);
        }
        case "test": {
          const result = await tryServer(addedServer(fromForm(body)), projectId, signal);
          return result;
        }
        case "check": {
          const settings = load();
          const on = find(settings, projectId).servers.filter((server) => isServerOn(server, settings, projectId));
          await Promise.all(on.map(async (server) => seen.set(serverKey(server), await tryServer(server, projectId, signal))));
          return list(projectId);
        }
        default:
          throw new HttpError(404, "not found");
      }
    },

    /**
     * Calls one tool of a server for a watch, and only if the server says that it changes nothing. The text it
     * returns is data for the caller to sort, not something to run.
     */
    async poll(projectId: string, serverName: string, tool: string, args: Record<string, unknown>, signal: AbortSignal, gate: (tool: string, writes: boolean, input: unknown) => "allow" | "ask" | "deny"): Promise<string> {
      const settings = load();
      const server = find(settings, projectId).servers.find((each) => each.name === serverName && isServerOn(each, settings, projectId));
      if (!server) throw new Error(`the server "${serverName}" is not on for this project`);
      // Nobody is there to answer, so a watch goes only where Tandem Bot would go without asking.
      if (server.scope === "repo") throw new Error(`"${serverName}" comes from the project's own files, which a watch does not trust`);
      if (settings.askAll || settings.askReads.includes(projectId)) throw new Error("this project asks before every tool, which a watch cannot answer");
      const connection = await connectMcp(server, { host, folders: foldersOf(projectId), signal });
      try {
        const info = connection.tools.find((each) => each.name === tool);
        if (!info) throw new Error(`"${serverName}" has no tool "${tool}"`);
        if (info.writes) throw new Error(`"${tool}" does not say it only reads, so a watch will not call it`);
        if (gate(tool, info.writes, args) !== "allow") throw new Error(`Tandem Bot's rules would ask before "${tool}", so a watch will not call it`);
        const result = await connection.call(tool, args, signal);
        if (result.isError) throw new Error(result.text);
        return result.structured ?? result.text;
      } finally {
        await connection.close();
      }
    },

    /** Connects the servers one turn may use. Undefined when there are none. */
    async open(projectId: string | null, signal: AbortSignal) {
      const settings = load();
      const servers = find(settings, projectId).servers.filter((server) => isServerOn(server, settings, projectId));
      if (servers.length === 0) return undefined;
      const askReads = projectId !== null && settings.askReads.includes(projectId);
      // A rule belongs to a project, so a chat without one has none.
      const rules =
        projectId === null
          ? undefined
          : {
              has: (key: string) => Object.hasOwn(load().always[projectId] ?? {}, key),
              add: (key: string, name: string, origin: string) =>
                change((settings) => {
                  const line = lineOf(servers.find((server) => serverKey(server) === key)!);
                  settings.always[projectId] = { ...settings.always[projectId], [key]: { name, line, origin, at: Date.now() } };
                }),
            };
      const session = await openMcp(servers, { host, folders: foldersOf(projectId), signal, askReads, cache, ...(rules ? { rules } : {}) });
      return { session, coordinator: settings.coordinator, askAll: settings.askAll };
    },
  };
}

export type McpService = ReturnType<typeof createMcpService>;
