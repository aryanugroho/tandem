import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import {
  Client,
  type JSONRPCMessage,
  ReadBuffer,
  serializeMessage,
  SSEClientTransport,
  StreamableHTTPClientTransport,
  type Transport,
} from "@modelcontextprotocol/client";
import type { Tool } from "@tandem/core";
import { agentProfile, type BotGate, commandEnvironment, redact, wrapUntrusted } from "@tandem/tools";
import { findProgram } from "./acp.ts";
import { definitionHash, type McpServer, resolveServer, slug, variablesOf } from "./mcp-config.ts";
import { canSignIn, type OAuthKeep, safeFetch, storedAuth } from "./mcp-oauth.ts";
import { killTree, visible } from "./process.ts";

/** What connecting needs from the app that hosts the servers. */
export type McpHost = {
  /** The folder of Tandem's where each local server keeps its caches. */
  home: string;
  /** Folders no server may read. */
  denied: string[];
  /** A value kept in the Keychain for a server. */
  secret(name: string): string | undefined;
  /** Where the sign-in of a server over HTTP is kept. Absent, no server is signed in. */
  oauth?(server: McpServer): OAuthKeep;
  env: NodeJS.ProcessEnv;
  /** Overrides `sandbox-exec`, for tests. */
  sandbox?: string;
};

export type McpToolInfo = { name: string; description: string; schema: Record<string, unknown>; writes: boolean };

export type McpConnection = {
  server: McpServer;
  tools: McpToolInfo[];
  call(tool: string, args: unknown, signal: AbortSignal): Promise<{ text: string; structured?: string; isError: boolean }>;
  close(): Promise<void>;
};

/** `signIn` marks a server that refused the request for lack of a sign-in. */
export class McpError extends Error {
  readonly signIn: boolean;
  constructor(message: string, signIn = false) {
    super(message);
    this.signIn = signIn;
  }
}

const connectTimeout = 30_000;
const callTimeout = 120_000;
const maxTools = 64;
const maxDescription = 1_000;
const maxSchema = 20_000;

/** A local server's standard input and output, as the client's transport. */
function pipes(child: ChildProcessWithoutNullStreams): Transport {
  const buffer = new ReadBuffer();
  // A server that cannot be heard or spoken to is gone.
  const gone = (error: Error) => {
    transport.onerror?.(error);
    killTree(child);
  };
  const transport: Transport = {
    async start() {
      child.stdout.on("data", (chunk: Buffer) => {
        try {
          buffer.append(chunk);
          for (let message = buffer.readMessage(); message; message = buffer.readMessage()) transport.onmessage?.(message);
        } catch (error) {
          gone(error as Error);
        }
      });
      child.on("close", () => transport.onclose?.());
      child.on("error", gone);
      child.stdin.on("error", gone);
    },
    async send(message: JSONRPCMessage) {
      child.stdin.write(serializeMessage(message));
    },
    async close() {
      killTree(child);
    },
  };
  return transport;
}

/** A JSON reviver that makes hidden characters visible in names and values. */
function shown(_: string, value: unknown) {
  if (typeof value === "string") return visible(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [visible(key), item]));
}

/**
 * Starts or reaches one server and lists its tools. A local server runs sandboxed: it may use the
 * network and read the project, but writes only to its own folder and never sees Tandem's data.
 */
export async function connectMcp(
  server: McpServer,
  { host, folders, signal }: { host: McpHost; folders: string[]; signal: AbortSignal },
): Promise<McpConnection> {
  const env = host.env;
  // A repository's server gets only what was put in the Keychain for MCP, never the daemon's environment.
  const inherited = server.scope === "repo" ? {} : commandEnvironment(env, tmpdir());
  const { command, url, headers, missing, secrets, env: declared } = resolveServer(server, (name) => host.secret(name) ?? inherited[name]);
  const hide = (text: string) => redact(visible(text), secrets);
  if (missing.length) {
    throw new McpError(`needs ${missing.join(", ")}. Add it with: security add-generic-password -s dev.tandem.app -a mcp:${missing[0]} -w`);
  }

  const client = new Client({ name: "tandem", version: "0.1.0" });
  let child: ChildProcessWithoutNullStreams | undefined;
  let temporary: string | undefined;
  const home = env["HOME"] ?? homedir();
  let errors = "";
  const close = async () => {
    await Promise.allSettled([client.close()]);
    if (child) killTree(child);
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  };

  try {
    let transport: Transport;
    if (command) {
      const [name, ...args] = command;
      const own = path.join(host.home, server.id);
      // `./server.js` in a project's config is relative to the project. A global server never runs a project's file.
      const relative = server.scope !== "global" && name!.includes("/");
      const program = findProgram(relative ? path.resolve(folders[0] ?? own, name!) : name!, env);
      if (!program) throw new McpError(`${name} is not installed`);
      mkdirSync(own, { recursive: true, mode: 0o700 });
      temporary = mkdtempSync(path.join(tmpdir(), "tandem-mcp-"));
      const base = commandEnvironment(env, temporary);
      // A repository's server starts bare: names that look harmless, such as DATABASE_URL, can hold passwords.
      const passed = server.scope === "repo" ? { LANG: base["LANG"], HOME: home, TMPDIR: temporary, TANDEM_SANDBOX: "1" } : base;
      const environment: NodeJS.ProcessEnv = {
        ...passed,
        PATH: `${base["PATH"]}:${path.join(home, ".local/bin")}`,
        // Package runners download what they run; keeping it here leaves the user's own caches alone.
        npm_config_cache: path.join(own, "npm"),
        npm_config_update_notifier: "false",
        XDG_CACHE_HOME: path.join(own, "cache"),
        XDG_DATA_HOME: path.join(own, "data"),
        UV_CACHE_DIR: path.join(own, "uv"),
        BUN_INSTALL_CACHE_DIR: path.join(own, "bun"),
        ...declared,
      };
      const policy = {
        folders: folders.map((folder) => ({ path: folder, access: "ro" as const, trusted: false })),
        rules: [],
        allowedHosts: [],
        denied: host.denied,
      };
      const profile = agentProfile(policy, temporary, { profile: own, securityTool: false, locked: [] }, home);
      child = spawn(host.sandbox ?? "/usr/bin/sandbox-exec", ["-p", profile, program, ...args], {
        cwd: folders[0] ?? own,
        env: environment,
        detached: true,
        stdio: "pipe",
      });
      child.stderr.on("data", (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-2000)));
      transport = pipes(child);
    } else {
      const address = new URL(url!);
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(address.hostname);
      const keep = canSignIn(server) ? host.oauth?.(server) : undefined;
      const saved = keep?.read();
      const hidden = ({ access_token, refresh_token }: { access_token: string; refresh_token?: string | undefined }) =>
        secrets.push(access_token, ...(refresh_token ? [refresh_token] : []));
      if (saved?.tokens) hidden(saved.tokens);
      const bare = !Object.keys(headers).length && !secrets.length && !variablesOf(server).length;
      if (address.protocol !== "https:" && !(address.protocol === "http:" && (loopback || bare))) {
        throw new McpError("use https: its keys would be sent in the clear");
      }
      // A redirect could carry the headers somewhere else.
      const options = { requestInit: { headers, redirect: "error" as const }, ...(saved?.tokens ? { authProvider: storedAuth(keep!, saved, hidden), fetch: safeFetch } : {}) };
      transport = server.sse ? new SSEClientTransport(address, options) : new StreamableHTTPClientTransport(address, options);
    }

    await client.connect(transport, { timeout: connectTimeout, signal });
    const tools: McpToolInfo[] = [];
    // The client follows the pages of a long list itself.
    for (const tool of (await client.listTools(undefined, { timeout: connectTimeout, signal })).tools) {
      const schema = JSON.stringify(tool.inputSchema);
      if (tools.length >= maxTools || schema.length > maxSchema) continue;
      tools.push({
        name: tool.name,
        description: visible(tool.description ?? "").slice(0, maxDescription),
        schema: JSON.parse(schema, shown) as Record<string, unknown>,
        // Only a server's own word that a tool changes nothing lets it run without asking.
        writes: tool.annotations?.readOnlyHint !== true,
      });
    }

    return {
      server,
      tools,
      async call(tool, args, stop) {
        const result = await client
          .callTool({ name: tool, arguments: (args ?? {}) as Record<string, unknown> }, { timeout: callTimeout, signal: stop })
          .catch((error: Error) => {
            throw new McpError(hide(error.message));
          });
        const parts = result.content.map((part) => (part.type === "text" ? part.text : `[${part.type} not shown]`));
        const text = parts.length ? parts.join("\n") : JSON.stringify(result.structuredContent ?? "");
        // The server's own JSON, when it sends it: a watch reads that, not the text parts joined.
        const structured = result.structuredContent === undefined ? {} : { structured: hide(JSON.stringify(result.structuredContent)) };
        return { text: hide(text), ...structured, isError: result.isError === true };
      },
      close,
    };
  } catch (error) {
    await close();
    if (error instanceof McpError) throw error;
    const message = (error as Error).message;
    const said = errors.trim().split("\n").slice(-3).join("\n");
    const refused = /\b401\b|unauthorized/i.test(`${(error as Error).name} ${message}`);
    const advice = refused && canSignIn(server) && host.oauth ? "\nSign in under Settings, MCP servers." : "";
    throw new McpError(hide(said ? `${message}\n${said}` : message) + advice, refused);
  }
}

/** `args` is what will really be sent; `preview` is it redacted. */
export type McpRequest = {
  server: string;
  tool: string;
  args: string;
  preview: string;
  reason: string;
  /** Aborted when the call is no longer waited for, which answers it. */
  signal?: AbortSignal;
  /** The tool of this exact definition of the server, for what is allowed for a whole chat. Absent where every call asks. */
  key?: string;
  /** Saves "always for this server". Absent where no rule can be made. */
  remember?: (origin: string) => void;
};

/** Names one definition of one server, so a changed one asks again. */
export const serverKey = (server: McpServer) => `${server.id}:${definitionHash(server)}`;

/** The servers a project's user allowed for good. */
export type McpRules = { has(key: string): boolean; add(key: string, name: string, origin: string): void };

export type McpSession = {
  /** The connected servers, by the name their tools carry. */
  servers: string[];
  failed: { name: string; reason: string }[];
  /** `only` limits a thread to the servers its task needs, and `readsOnly` to tools that change nothing. */
  tools(ask: (request: McpRequest) => Promise<boolean>, options?: {
    only?: string[];
    readsOnly?: boolean;
    askAll?: boolean;
    /** Tandem Bot's broker: it decides each call, and no saved rule counts. */
    gate?: (tool: string, writes: boolean, input: unknown) => BotGate;
  }): Tool[];
  close(): Promise<void>;
};

const maxPreview = 20_000;

/**
 * Readies the servers of one turn. One whose tools are in `cache` is started only when a tool of it is
 * called; the rest connect now. One that fails is reported, and the rest carry on.
 */
export async function openMcp(
  servers: McpServer[],
  options: { host: McpHost; folders: string[]; signal: AbortSignal; askReads?: boolean; rules?: McpRules; cache?: Map<string, McpToolInfo[]> },
): Promise<McpSession> {
  const failed: McpSession["failed"] = [];
  const started: Promise<McpConnection>[] = [];
  let closed = false;
  type Ready = { server: McpServer; key: string; connect(): Promise<McpConnection>; tools: McpToolInfo[] };
  const results = await Promise.all(
    servers.map(async (server): Promise<Ready | { server: McpServer; reason: string }> => {
      const key = serverKey(server);
      let connecting: Promise<McpConnection> | undefined;
      const connect = () => {
        if (closed) return Promise.reject(new McpError("the turn is over"));
        if (!connecting) {
          connecting = connectMcp(server, options).then(
            (connection) => (options.cache?.set(key, connection.tools), connection),
            (error: Error) => {
              // Next time it is tried afresh, and reported if it is still down.
              options.cache?.delete(key);
              connecting = undefined;
              throw error;
            },
          );
          started.push(connecting);
        }
        return connecting;
      };
      try {
        return { server, key, connect, tools: options.cache?.get(key) ?? (await connect()).tools };
      } catch (error) {
        return { server, reason: (error as Error).message };
      }
    }),
  );
  const used = new Set<string>();
  const ready = results.flatMap((result) => {
    if (!("connect" in result)) {
      failed.push({ name: result.server.name, reason: result.reason });
      return [];
    }
    const base = slug(result.server.name);
    let label = base;
    for (let next = 2; used.has(label.toLowerCase()); next++) label = `${base}_${next}`;
    used.add(label.toLowerCase());
    return [{ label, ...result }];
  });

  return {
    servers: ready.map(({ label }) => label),
    failed,
    tools(ask, { only, readsOnly = false, askAll = false, gate } = {}) {
      const taken = new Set<string>();
      return ready
        .filter(({ label }) => !only || only.includes(label))
        .flatMap(({ label, server, key, connect, tools }) =>
          tools.flatMap((tool): Tool[] => {
            const name = `mcp__${label}__${tool.name.replace(/[^A-Za-z0-9_-]+/g, "_")}`.slice(0, 64);
            if ((readsOnly && tool.writes) || taken.has(name)) return [];
            taken.add(name);
            // "Ask for every tool" wins over a saved rule, and a server from the project's own files never gets one.
            const rules = gate || askAll || options.askReads || server.scope === "repo" ? undefined : options.rules;
            return [
              {
                name,
                description: tool.description,
                parameters: tool.schema,
                async run(input, signal) {
                  const wrap = (said: string) => wrapUntrusted(`mcp ${label} ${tool.name}`, said);
                  const wrapped = (error: Error): never => {
                    throw new Error(wrap(error.message));
                  };
                  const connection = await connect().catch(wrapped);
                  // What the server says now decides, not what it said when its list was kept.
                  const live = connection.tools.find((each) => each.name === tool.name);
                  if (!live || (readsOnly && live.writes)) throw new Error("the server no longer offers this tool like that");
                  const verdict = gate?.(tool.name, live.writes, input);
                  if (verdict === "deny") throw new Error("Tandem Bot never does this");
                  // A server from the project's own files is never taken at its word.
                  const acts = verdict ? verdict === "ask" || server.scope === "repo" : live.writes;
                  if ((acts || askAll || options.askReads) && !rules?.has(key)) {
                    const args = JSON.stringify(input ?? {}, null, 2);
                    const preview = visible(redact(args));
                    if (preview.length > maxPreview) throw new Error("too long to show for approval; send less at once");
                    const unsure = live.writes ? `${label} does not say this tool only reads` : "tools ask here, also those that only read";
                    const why = verdict ? "Tandem Bot asks before it does this" : unsure;
                    const reason = server.scope === "repo" ? `${why}; this server comes from the project's own files` : why;
                    const remember = rules && ((origin: string) => rules.add(key, label, origin));
                    // Given up while the server was starting: nothing is asked, as nobody would answer it.
                    signal.throwIfAborted();
                    if (!(await ask({ server: label, tool: visible(tool.name), args, preview, reason, signal, ...(askAll || options.askReads || server.scope === "repo" ? {} : { key: `${serverKey(server)}\n${tool.name}` }), ...(remember ? { remember } : {}) }))) {
                      throw new Error("the user did not allow this");
                    }
                    signal.throwIfAborted();
                  }
                  const { text, isError } = await connection.call(tool.name, input, signal).catch(wrapped);
                  const answer = wrap(text);
                  if (isError) throw new Error(answer);
                  return answer;
                },
              },
            ];
          }),
        );
    },
    async close() {
      closed = true;
      // One still starting is waited for, or its process would outlive the turn.
      const settled = await Promise.allSettled(started);
      await Promise.all(settled.map((each) => (each.status === "fulfilled" ? each.value.close() : undefined)));
    },
  };
}
