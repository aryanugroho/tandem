import { spawn } from "node:child_process";
import { accessSync, constants, lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { client, ndJsonStream, PROTOCOL_VERSION, type RequestPermissionRequest, type RequestPermissionResponse } from "@agentclientprotocol/sdk";
import type { Answer, AgentEvent, Tool } from "@tandem/core";
import { agentProfile, commandEnvironment, decideAgent, isDenied, isNeverRead, type Policy, redact } from "@tandem/tools";
import { serveTools } from "./mcp-proxy.ts";
import { killTree, visible } from "./process.ts";
import { quotaWindows } from "./quota.ts";
import { tokenPipe } from "./token-pipe.ts";

/** An agent with its own tools, run through the Agent Client Protocol. */
export type Runtime = {
  name: string;
  command: string[];
  /** What to say when the command is missing. */
  install: string;
  /** Permission modes that ask before acting. The first one the agent has is used; no other is accepted. */
  modes: string[];
  env?: Record<string, string>;
  /** Points an adapter at the CLI already installed, with its sign-in. */
  cli?: { variable: string; command: string };
  /** Sent with the new session. */
  meta?: Record<string, unknown>;
  /** How it is told to keep its sign-in, sessions and settings in Tandem's folder instead of the user's. */
  moveWith: { variable: string } | { flag: string };
  /** The command that signs it in there, once, in Terminal. */
  signIn?: string;
  /** It signs in with a token the user approves in the browser, which Tandem keeps and hands it in this variable. */
  tokenVariable?: string;
  /** A command that answers its plan windows over JSON-RPC, so they are known without a prompt. */
  appServer?: string[];
  /** Commands of the agent's own, run in its profile: who is signed in, how to sign out, and its plan windows as JSON. */
  status?: string[];
  signOut?: string[];
  usage?: string[];
  /** Those commands take no profile, so they read the user's own folder, which the sandbox closes: they run without it. They are fixed words with nothing sent to a model. */
  bare?: boolean;
  /** Whether it reads its sign-in from the Keychain. */
  securityTool: boolean;
  /** What in its profile configures or instructs it, so no thread may write it. */
  locked: string[];
  /** Its profile is empty at every start and thrown away after. */
  fresh?: boolean;
  /** Values it was given that are never shown. */
  secrets?: string[];
};

/** A runtime with the folder of Tandem's that holds its profile, and the model the user chose for it, if any. */
export type PreparedRuntime = Runtime & { profile: string; model?: string; token?: string };

/** One model an agent offers. */
export type AgentModel = { id: string; name: string };

/** The models an agent says it can run, and the setting that picks one: from its own answer, never from a list of ours. */
export function modelChoices(options: { id: string; category?: string | null; type: string; options?: unknown }[] | null | undefined): { configId: string; models: AgentModel[]; current: string | null } {
  const found = (options ?? []).find((option) => option.category === "model" && option.type === "select");
  if (!found) return { configId: "", models: [], current: null };
  const offered = (found.options ?? []) as ({ value: string; name: string } | { options: { value: string; name: string }[] })[];
  const models = offered.flatMap((entry) => ("options" in entry ? entry.options : [entry])).map(({ value, name }) => ({ id: value, name }));
  return { configId: found.id, models, current: (found as { currentValue?: string }).currentValue ?? null };
}

/** What the user types in a terminal to sign an agent in to Tandem's own profile of it. */
export function signInCommand(runtime: Runtime, profile: string): string {
  const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
  const { moveWith } = runtime;
  // The agent's own settings go with it (where it keeps its sign-in, for one), as they do when it runs.
  const env = Object.entries(runtime.env ?? {}).map(([name, value]) => `${name}=${quote(value)} `).join("");
  return "variable" in moveWith ? `${env}${moveWith.variable}=${quote(profile)} ${runtime.signIn}` : `${env}${runtime.signIn} ${moveWith.flag} ${quote(profile)}`;
}

export const runtimes = {
  claude: {
    name: "Claude Code",
    command: ["claude-agent-acp"],
    install: "npm install -g @agentclientprotocol/claude-agent-acp",
    modes: ["default"],
    cli: { variable: "CLAUDE_CODE_EXECUTABLE", command: "claude" },
    // No settings files or MCP config: a repository's could allow its own commands. Tandem sends the instructions itself.
    meta: { claudeCode: { options: { settingSources: [], strictMcpConfig: true, allowDangerouslySkipPermissions: false } } },
    // The scrub keeps API keys out of the commands, hooks and servers it starts.
    env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1" },
    locked: ["settings.json", "settings.local.json", "CLAUDE.md", "hooks", "agents", "commands", "skills", "plugins", "rules", "output-styles"],
    moveWith: { variable: "CLAUDE_CONFIG_DIR" },
    // Its sandbox keeps the Keychain closed, where Claude could not save a sign-in at all, so it gets a long-lived token.
    tokenVariable: "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
    securityTool: false,
  },
  codex: {
    name: "Codex CLI",
    command: ["codex-acp"],
    install: "npm install -g @agentclientprotocol/codex-acp",
    // Every edit and command is asked for. Its wider modes skip that, and its own sandbox cannot nest.
    modes: ["read-only"],
    // Its HTTPS reads the system roots through the Security service, which the sandbox closes; the bundle file the system keeps does the same without it.
    env: { INITIAL_AGENT_MODE: "read-only", SSL_CERT_FILE: "/etc/ssl/cert.pem" },
    cli: { variable: "CODEX_PATH", command: "codex" },
    moveWith: { variable: "CODEX_HOME" },
    signIn: "codex login",
    signOut: ["codex", "logout"],
    appServer: ["codex", "-c", "approval_policy=on-request", "-c", "features.plugins=false", "app-server"],
    securityTool: false,
    locked: [".env", "config.toml", "AGENTS.md", "AGENTS.override.md", "hooks.json", "rules", "skills", "prompts"],
  },
  agy: {
    name: "Antigravity",
    command: ["agy", "acp"],
    install: "install the Antigravity CLI",
    modes: ["default", "ask"],
    moveWith: { flag: "--gemini-dir" },
    signIn: "agy acp --login",
    status: ["agy", "login", "--status"],
    signOut: ["agy", "logout"],
    usage: ["agy", "usage", "--json"],
    bare: true,
    // Its sign-in sits in the Keychain: without it the agent asks to sign in again at every start.
    securityTool: true,
    locked: [".env", "config", "antigravity-cli/settings.json", "antigravity-cli/bin", "GEMINI.md", "AGENTS.md"],
  },
} satisfies Record<string, Runtime>;

export type RuntimeName = keyof typeof runtimes;

/** The npm package an agent's install line names; null where the line only says what to do by hand. */
export function installPackage(runtime: Runtime): string | null {
  return /^npm install -g (@?[\w.-]+(?:\/[\w.-]+)?)$/.exec(runtime.install)?.[1] ?? null;
}

/** Where a command is, on the PATH the agent would get. Null when it is not installed. */
export function findProgram(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const folders = [...commandEnvironment(env, tmpdir())["PATH"]!.split(":"), path.join(env["HOME"] ?? homedir(), ".local/bin")];
  const candidates = path.isAbsolute(command) ? [command] : folders.map((folder) => path.join(folder, command));
  return (
    candidates.find((candidate) => {
      try {
        accessSync(candidate, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }) ?? null
  );
}

export type AcpRequest = { title: string; path: string; preview: string; /** A shell command that is all the agent asks for. */ command?: string };

export type AcpOptions = {
  runtime: PreparedRuntime;
  policy: Policy;
  cwd: string;
  prompt: string;
  /** False for research: requests to change files are refused without asking. */
  edits: boolean;
  /** Tandem's tools are the only way it acts: its own shell and web fetches are refused, not asked about. */
  brokered?: boolean;
  signal: AbortSignal;
  /** The MCP tools of its task, offered through Tandem. */
  tools?: Tool[];
  /** Told when the agent cannot take them. */
  unreachable?(): void;
  /** Asks the user about one action the agent wants to take. Without it every action is refused. */
  approve?(request: AcpRequest): Promise<Answer>;
  /** Why a thread on this agent waits for its plan window, or null. */
  held?(): string | null;
  env?: NodeJS.ProcessEnv;
  /** Overrides `sandbox-exec`, for tests. */
  sandbox?: string;
  /** Only checks that it starts and has a mode that asks; no prompt is sent. */
  probe?: boolean;
  /** Told which models the agent offers, as soon as its session starts. */
  onModels?(models: AgentModel[]): void;
};

// The user approves what they can read: longer is refused, not cut off.
const maxPreview = 20_000;
const changing = new Set(["edit", "delete", "move"]);
const ownTools = new Set<string | null | undefined>(["execute", "fetch"]);
/** Whether what an agent failed with is that nobody is signed in to it. */
export const asksToSignIn = (reason: string) => /auth|log ?in|api key|credential/i.test(reason);

type ToolCallDetail = RequestPermissionRequest["toolCall"];

/** The tool of Tandem's that a call is for. Agents name it their own way: "mcp__tandem__x", "tandem: x", "tandem/x", "x (tandem MCP Server)". */
function ownToolOf(call: ToolCallDetail, names: ReadonlyMap<string, string>): string | undefined {
  const said = [call.name, (call._meta?.["claudeCode"] as { toolName?: unknown } | undefined)?.toolName, call.title];
  for (const text of said) {
    if (typeof text !== "string") continue;
    const [, before, after] = /^(?:Tool: )?(?:mcp__)?tandem(?:__|: ?|[/.])([\w.-]+)|^([\w.-]+) \(tandem MCP Server\)$/.exec(text) ?? [];
    const name = names.get(before ?? after ?? "");
    if (name) return name;
  }
  return undefined;
}

/** What a call was given, short enough to keep and to show. */
function shortened(value: unknown, clean: (text: string) => string, depth = 0): unknown {
  // Cleaned before it is cut to size, so a secret cut in two is not missed.
  if (typeof value === "string") return clean(value.slice(0, 4_000)).slice(0, 500);
  if (typeof value !== "object" || value === null) return value;
  if (depth > 3) return "…";
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => shortened(item, clean, depth + 1));
  return Object.fromEntries(Object.entries(value).slice(0, 20).map(([key, item]) => [clean(key.slice(0, 100)), shortened(item, clean, depth + 1)]));
}

/** The words of a result, whichever way the agent wraps them. */
function wordsOf(result: unknown): string {
  if (typeof result === "string") return result;
  if (Array.isArray(result)) return result.map(wordsOf).filter(Boolean).join("\n");
  if (typeof result !== "object" || result === null) return "";
  const { text, content, formatted_output, output, stdout } = result as Record<string, unknown>;
  const inside = text ?? content ?? formatted_output ?? output ?? stdout;
  // A picture, a terminal or a diff has no words of its own.
  return inside !== undefined ? wordsOf(inside) : "type" in result ? "" : JSON.stringify(result);
}

// A file's text is not kept: the step says which file it was.
const withoutWords = new Set(["read", "edit", "delete", "move", "search", "think"]);

function describe(call: ToolCallDetail, secrets?: readonly string[]): string {
  const parts = [call.title ?? call.kind ?? "an action"];
  if (call.rawInput !== undefined) parts.push(JSON.stringify(call.rawInput, null, 2));
  else {
    for (const item of call.content ?? []) {
      if (item.type === "diff") parts.push(`--- ${item.path}`, item.newText);
    }
  }
  return visible(redact(parts.join("\n"), secrets));
}

// A card with one line can allow only a request that is nothing but that line. Any other field could change what
// running it means (another folder, more permissions, no sandbox), so an unknown one is one field too many.
function commandLine(call: ToolCallDetail, cwd: string, secrets: readonly string[]): string | undefined {
  if (call.kind !== "execute" || !call.rawInput) return;
  const { command, description: _, timeout: __, cwd: at = cwd, ...rest } = call.rawInput as Record<string, unknown>;
  const plain = at === cwd && Object.values(rest).every((value) => value === false || value === null);
  return plain && typeof command === "string" && redact(command, secrets) === command ? command : undefined;
}

/** Runs one brief with an outside agent, confined to the policy's folders, and reports what it does. */
export async function* runAcp(options: AcpOptions): AsyncGenerator<AgentEvent> {
  const { runtime, policy, cwd, signal, env = process.env, sandbox = "/usr/bin/sandbox-exec" } = options;
  const [name, ...args] = runtime.command;
  const program = findProgram(name!, env);
  if (!program) {
    yield { type: "failed", reason: `${runtime.name} is not installed. To add it: ${runtime.install}` };
    return;
  }
  const hold = () => {
    const reason = options.held?.();
    return reason ? ({ type: "failed", reason, quota: runtime.name } as const) : null;
  };
  if (runtime.tokenVariable && !runtime.token) {
    yield { type: "failed", reason: `${runtime.name} is not signed in. Sign in under Settings > Providers.` };
    return;
  }
  const installed = runtime.cli && findProgram(runtime.cli.command, env);
  // Its sign-in is handed to its own CLI, so without that there is no safe way to sign it in.
  if (runtime.token && !installed) {
    yield { type: "failed", reason: `${runtime.name} needs ${runtime.cli?.command ?? "its own CLI"}, which is not installed.` };
    return;
  }
  const temporary = mkdtempSync(path.join(tmpdir(), "tandem-agent-"));
  const own = runtime.fresh ? path.join(temporary, "home") : runtime.profile;
  // The agent can write inside its profile but not replace it, so a link here was never its doing to follow.
  try {
    mkdirSync(own, { recursive: true, mode: 0o700 });
  } catch {
    // Something else is there; said below.
  }
  if (!lstatSync(own, { throwIfNoEntry: false })?.isDirectory()) {
    rmSync(temporary, { recursive: true });
    yield { type: "failed", reason: `${runtime.name}: ${own} is not a folder` };
    return;
  }
  // The folders around locked files exist first, so the agent never needs to make or move them.
  for (const name of runtime.locked) mkdirSync(path.join(own, path.dirname(name)), { recursive: true });
  // The proxy's token joins them once there is one.
  const secrets = [...(runtime.secrets ?? []), ...(runtime.token ? [runtime.token] : [])];
  const hidden = (text: string) => redact(text, secrets);
  const environment: NodeJS.ProcessEnv = { ...commandEnvironment(env, temporary), ...runtime.env };
  environment["PATH"] = `${environment["PATH"]}:${path.join(env["HOME"] ?? homedir(), ".local/bin")}`;
  if (installed) environment[runtime.cli!.variable] = installed;
  const handed = runtime.token ? tokenPipe(path.dirname(runtime.profile), runtime.token) : undefined;
  if (handed) {
    environment[runtime.tokenVariable!] = "3";
    environment["TANDEM_TOKEN_PIPE"] = handed.pipe;
    environment["TANDEM_CLI"] = installed!;
    environment[runtime.cli!.variable] = handed.wrapper;
  }
  const { moveWith } = runtime;
  if ("variable" in moveWith) environment[moveWith.variable] = own;
  else args.push(moveWith.flag, own);

  const profile = agentProfile(policy, temporary, { ...runtime, profile: own, ...(handed ? { readable: handed.folder } : {}) }, env["HOME"] ?? homedir());
  const child = spawn(sandbox, ["-p", profile, program, ...args], { cwd, env: environment, detached: true, stdio: "pipe" });
  let errors = "";
  child.stderr.on("data", (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-2000)));
  const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()).on("error", () => resolve()));
  // Something it left running may hold the pipes open; they are closed once its last words are read.
  void exited.then(() =>
    setTimeout(() => {
      child.stdout.destroy();
      child.stderr.destroy();
    }, 200),
  );
  const stop = () => killTree(child);
  // An agent that closes its input is gone.
  child.stdin.on("error", stop);
  signal.addEventListener("abort", stop, { once: true });

  const allowed = new Set<string>();
  async function permission({ options: offered, toolCall }: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    // Never "always": that is written into the agent's own settings, where Tandem cannot take it back.
    const answer = (kind: "allow_once" | "reject_once"): RequestPermissionResponse => {
      const option = offered.find((candidate) => candidate.kind === kind);
      return { outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } };
    };
    const files = (toolCall.locations ?? []).map((location) => path.resolve(cwd, location.path));
    if (files.some((file) => isNeverRead(file) || isDenied(policy, file))) return answer("reject_once");
    if (!options.edits && changing.has(toolCall.kind ?? "")) return answer("reject_once");
    if (options.brokered && ownTools.has(toolCall.kind)) return answer("reject_once");
    const command = commandLine(toolCall, cwd, secrets);
    const other = (toolCall.kind ?? "other") === "other";
    const verdict = decideAgent({ kind: toolCall.kind, files, command, cwd, tandemTool: other && (options.brokered === true || /^mcp__tandem__/.test(toolCall.title ?? "")) }, policy).kind;
    if (verdict !== "ask") return answer(verdict === "allow" ? "allow_once" : "reject_once");
    const preview = describe(toolCall, secrets);
    if (preview.length > maxPreview) return answer("reject_once");
    const key = JSON.stringify([toolCall.kind, files, preview]);
    if (!allowed.has(key)) {
      const said = !options.approve ? "deny" : await options.approve({ title: visible(hidden(toolCall.title ?? "an action")), path: files[0] ?? cwd, preview, ...(command ? { command } : {}) });
      if (said === "deny") return answer("reject_once");
      if (said === "turn") allowed.add(key);
    }
    return answer("allow_once");
  }

  const app = client({ name: "tandem" }).onRequest("session/request_permission", ({ params }) => permission(params));
  const connection = app.connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>));
  let proxy: Awaited<ReturnType<typeof serveTools>> | undefined;
  try {
    signal.throwIfAborted();
    const agent = connection.agent;
    const { agentCapabilities } = await agent.request("initialize", { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} });
    if (options.tools?.length) {
      if (agentCapabilities?.mcpCapabilities?.http) proxy = await serveTools(options.tools, signal);
      else options.unreachable?.();
    }
    // In the request, not its environment or arguments, which other processes can read.
    const mcpServers = proxy ? [{ type: "http" as const, name: "tandem", url: proxy.url, headers: [{ name: "Authorization", value: `Bearer ${proxy.token}` }] }] : [];
    if (proxy) secrets.push(proxy.token);
    const session = await agent.buildSession({ cwd, mcpServers, ...(runtime.meta ? { _meta: runtime.meta } : {}) }).start();

    const offered = session.modes?.availableModes.map((mode) => mode.id) ?? [];
    const mode = runtime.modes.find((id) => offered.includes(id));
    if (!mode) throw new Error(`it has no mode that asks before acting (it offers ${offered.join(", ") || "none"})`);
    if (session.modes!.currentModeId !== mode) await agent.request("session/set_mode", { sessionId: session.sessionId, modeId: mode });
    const choices = modelChoices(session.newSessionResponse.configOptions);
    options.onModels?.(choices.models);
    if (options.probe) {
      yield { type: "done", text: mode };
      return;
    }
    // The model the user chose for this agent; one the agent no longer offers leaves it on its own default rather than stopping every run.
    if (runtime.model !== undefined && runtime.model !== choices.current && choices.models.some((model) => model.id === runtime.model)) {
      await agent.request("session/set_config_option", { sessionId: session.sessionId, configId: choices.configId, value: runtime.model });
    }

    let text = "";
    // The end of what was said waits for what follows, so a value cut in two is still hidden.
    const tail = Math.max(0, ...secrets.map((value) => value.length - 1));
    let waiting = "";
    function* rest(): Generator<AgentEvent> {
      if (!waiting) return;
      text += waiting;
      yield { type: "text", text: waiting };
      waiting = "";
    }
    const clean = (text: string) => visible(hidden(text));
    const calls = new Map<string, { name: string; own: string | undefined; started: number; kind?: string | undefined; files?: string[]; input: unknown; said: string; result?: unknown }>();
    const turn = session.prompt(options.prompt);
    let filled = "";
    const failed = turn.then(() => new Promise<never>(() => {}));
    failed.catch(() => {});
    for (;;) {
      const message = await Promise.race([session.nextUpdate(), failed]);
      if (message.kind === "stop") {
        yield* rest();
        if (message.stopReason === "end_turn") yield { type: "done", text };
        else if (message.stopReason === "cancelled") yield { type: "cancelled" };
        else yield { type: "failed", reason: `${runtime.name} stopped: ${message.stopReason}` };
        return;
      }
      const { update } = message;
      if (update.sessionUpdate === "current_mode_update" && !runtime.modes.includes(update.currentModeId)) {
        throw new Error(`it switched to "${update.currentModeId}", which acts without asking`);
      }
      if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
        waiting += update.content.text;
        if (secrets.length) waiting = hidden(waiting);
        const delta = waiting.slice(0, Math.max(0, waiting.length - tail));
        waiting = waiting.slice(delta.length);
        text += delta;
        if (delta) yield { type: "text", text: delta };
      }
      if (update.sessionUpdate === "usage_update") {
        const windows = quotaWindows(update._meta?.["_claude/rateLimit"]);
        if (windows.length) yield { type: "quota", agent: runtime.name, windows };
        // Sent again and again while nothing moves, so only a change is kept.
        const { used, size } = update;
        if (size > 0 && filled !== `${used}/${size}`) {
          filled = `${used}/${size}`;
          yield { type: "context-use", agent: runtime.name, used, size };
        }
      }
      if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
        const { toolCallId, status } = update;
        let call = calls.get(toolCallId);
        if (!call) {
          // What was said before the step shows before it.
          yield* rest();
          const own = ownToolOf(update, proxy?.names ?? new Map());
          const input = own || !withoutWords.has(update.kind ?? "") ? shortened(update.rawInput ?? {}, clean) : {};
          call = { name: own ?? clean(update.title ?? "tool"), own, started: performance.now(), input, said: JSON.stringify([input, update.kind]) };
          calls.set(toolCallId, call);
          yield { type: "tool-start", call: { id: toolCallId, name: call.name, input }, ...(update.kind ? { kind: update.kind } : {}) };
        }
        // Which file it is may only be said after the step has started.
        call.kind = update.kind ?? call.kind;
        const wordless = !call.own && withoutWords.has(call.kind ?? "");
        if (update.rawInput !== undefined && !wordless) call.input = shortened(update.rawInput, clean);
        call.result = update.rawOutput ?? update.content ?? call.result;
        const named = [...(update.locations ?? []), ...(update.content ?? []).filter((item) => item.type === "diff")].map((item) => item.path);
        if (named.length) call.files = [...new Set([...(call.files ?? []), ...named])].slice(0, 50);
        if (status === "completed" || status === "failed") {
          const access = call.kind === "read" ? "read" : call.kind === "edit" ? "write" : undefined;
          const files = access && call.files ? { files: call.files.map((file) => ({ path: visible(hidden(path.resolve(cwd, file))), access }) as const) } : {};
          const durationMs = Math.round(performance.now() - call.started);
          const command = call.own ? call.own === "run_command" : call.kind === "execute";
          const shows = command || (call.own ? call.own.startsWith("mcp__") : !wordless) || status === "failed";
          const most = command ? 20_000 : 4_000;
          const output = shows ? clean(wordsOf(call.result).slice(0, 2 * most)).slice(0, most) : "";
          const later = JSON.stringify([call.input, call.kind]) === call.said ? {} : { input: call.input, ...(call.kind ? { kind: call.kind } : {}) };
          yield { type: "tool-end", callId: toolCallId, name: call.name, isError: status === "failed", durationMs, ...(output ? { output } : {}), ...files, ...later };
          // Between two steps is where it can stop without cutting one in half.
          const over = hold();
          if (over) {
            yield over;
            return;
          }
        }
      }
    }
  } catch (error) {
    stop();
    await exited;
    const said = hidden(errors.trim().split("\n").slice(-3).join("\n"));
    const reason = `${runtime.name}: ${hidden((error as Error).message)}${said ? `\n${said}` : ""}`;
    const how = runtime.tokenVariable ? "Sign in again under Settings > Providers." : runtime.signIn && `Sign in once for Tandem, in Terminal: ${signInCommand(runtime, own)}`;
    const hint = how && asksToSignIn(reason) ? `\n${how}` : "";
    // A turn refused for the plan's limit says when it can run again.
    const windows = quotaWindows((error as { data?: { rateLimit?: unknown } }).data?.rateLimit);
    if (windows.length) yield { type: "quota", agent: runtime.name, windows };
    const limited = windows.some((window) => window.blocked) ? { quota: runtime.name } : {};
    yield signal.aborted ? { type: "cancelled" } : { type: "failed", reason: reason + hint, ...limited };
  } finally {
    signal.removeEventListener("abort", stop);
    proxy?.close();
    connection.close();
    stop();
    await exited;
    handed?.close();
    rmSync(temporary, { recursive: true, force: true });
  }
}
