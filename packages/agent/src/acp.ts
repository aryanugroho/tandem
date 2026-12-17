import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { client, ndJsonStream, PROTOCOL_VERSION, type RequestPermissionRequest, type RequestPermissionResponse } from "@agentclientprotocol/sdk";
import type { AgentEvent } from "@tandem/core";
import { type AgentAccess, agentProfile, commandEnvironment, isDenied, isNeverRead, type Policy, redact } from "@tandem/tools";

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
  access: AgentAccess;
};

const geminiConfig = [".gemini/settings.json", ".gemini/GEMINI.md", ".gemini/commands", ".gemini/extensions", ".gemini/policies", ".gemini/trustedFolders.json"];
const claudeConfig = ["settings.json", "settings.local.json", "CLAUDE.md", "hooks", "agents", "commands", "skills", "plugins", "rules"];

export const runtimes = {
  claude: {
    name: "Claude Code",
    command: ["claude-agent-acp"],
    install: "npm install -g @agentclientprotocol/claude-agent-acp",
    modes: ["default"],
    cli: { variable: "CLAUDE_CODE_EXECUTABLE", command: "claude" },
    // No settings files: a repository's could allow its own commands. Tandem sends the instructions itself.
    meta: { claudeCode: { options: { settingSources: [], allowDangerouslySkipPermissions: false } } },
    access: {
      state: [".claude", ".claude.json", ".cache/claude", "Library/Caches/claude-cli-nodejs"],
      config: claudeConfig.map((name) => `.claude/${name}`),
      securityTool: true,
    },
  },
  codex: {
    name: "Codex CLI",
    command: ["codex-acp"],
    install: "npm install -g @agentclientprotocol/codex-acp",
    // Every edit and command is asked for. Its wider modes skip that, and its own sandbox cannot nest.
    modes: ["read-only"],
    env: { INITIAL_AGENT_MODE: "read-only" },
    cli: { variable: "CODEX_PATH", command: "codex" },
    access: {
      state: [".codex"],
      config: [".codex/config.toml", ".codex/AGENTS.md", ".codex/hooks.json", ".codex/rules", ".codex/skills"],
      securityTool: false,
    },
  },
  gemini: {
    name: "Gemini CLI",
    command: ["gemini", "--acp", "--approval-mode", "default"],
    install: "npm install -g @google/gemini-cli",
    modes: ["default"],
    access: { state: [".gemini"], config: geminiConfig, securityTool: false },
  },
  agy: {
    name: "Antigravity",
    command: ["agy", "acp"],
    install: "install the Antigravity CLI",
    modes: ["default", "ask"],
    access: { state: [".gemini"], config: geminiConfig, securityTool: false },
  },
} satisfies Record<string, Runtime>;

export type RuntimeName = keyof typeof runtimes;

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

export type AcpRequest = { title: string; path: string; preview: string };

export type AcpOptions = {
  runtime: Runtime;
  policy: Policy;
  cwd: string;
  prompt: string;
  /** False for research: requests to change files are refused without asking. */
  edits: boolean;
  signal: AbortSignal;
  /** Asks the user about one action the agent wants to take. */
  approve(request: AcpRequest): Promise<"once" | "turn" | "deny">;
  env?: NodeJS.ProcessEnv;
  /** Overrides `sandbox-exec`, for tests. */
  sandbox?: string;
};

// The user approves what they can read: longer is refused, not cut off.
const maxPreview = 20_000;
const changing = new Set(["edit", "delete", "move"]);
const visible = (text: string) => text.replace(/[^\P{C}\n\t]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);

type ToolCallDetail = RequestPermissionRequest["toolCall"];

function describe(call: ToolCallDetail): string {
  const parts = [call.title ?? call.kind ?? "an action"];
  if (call.rawInput !== undefined) parts.push(JSON.stringify(call.rawInput, null, 2));
  else {
    for (const item of call.content ?? []) {
      if (item.type === "diff") parts.push(`--- ${item.path}`, item.newText);
    }
  }
  return visible(redact(parts.join("\n")));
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
  const temporary = mkdtempSync(path.join(tmpdir(), "tandem-agent-"));
  const environment: NodeJS.ProcessEnv = { ...commandEnvironment(env, temporary), ...runtime.env };
  environment["PATH"] = `${environment["PATH"]}:${path.join(env["HOME"] ?? homedir(), ".local/bin")}`;
  const installed = runtime.cli && findProgram(runtime.cli.command, env);
  if (installed) environment[runtime.cli!.variable] = installed;

  const profile = agentProfile(policy, temporary, runtime.access, env["HOME"] ?? homedir());
  const child = spawn(sandbox, ["-p", profile, program, ...args], { cwd, env: environment, detached: true, stdio: "pipe" });
  let errors = "";
  child.stderr.on("data", (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-2000)));
  const exited = new Promise<void>((resolve) => child.on("close", () => resolve()).on("error", () => resolve()));
  // The whole group, so nothing the agent started outlives the thread.
  const stop = () => {
    try {
      if (child.pid) process.kill(-child.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  };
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
    const preview = describe(toolCall);
    if (preview.length > maxPreview) return answer("reject_once");
    const key = JSON.stringify([toolCall.kind, files, preview]);
    if (!allowed.has(key)) {
      const said = await options.approve({ title: visible(toolCall.title ?? "an action"), path: files[0] ?? cwd, preview });
      if (said === "deny") return answer("reject_once");
      if (said === "turn") allowed.add(key);
    }
    return answer("allow_once");
  }

  const app = client({ name: "tandem" }).onRequest("session/request_permission", ({ params }) => permission(params));
  const connection = app.connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>));
  try {
    signal.throwIfAborted();
    const agent = connection.agent;
    await agent.request("initialize", { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} });
    const session = await agent.buildSession({ cwd, mcpServers: [], ...(runtime.meta ? { _meta: runtime.meta } : {}) }).start();

    const modes = session.modes;
    if (modes) {
      const offered = modes.availableModes.map((mode) => mode.id);
      const mode = runtime.modes.find((id) => offered.includes(id));
      if (!mode) throw new Error(`it has no mode that asks before acting (it offers ${offered.join(", ")})`);
      if (modes.currentModeId !== mode) await agent.request("session/set_mode", { sessionId: session.sessionId, modeId: mode });
    }

    let text = "";
    const calls = new Map<string, { name: string; started: number }>();
    const turn = session.prompt(options.prompt);
    const failed = turn.then(() => new Promise<never>(() => {}));
    failed.catch(() => {});
    for (;;) {
      const message = await Promise.race([session.nextUpdate(), failed]);
      if (message.kind === "stop") {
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
        text += update.content.text;
        yield { type: "text", text: update.content.text };
      }
      if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
        const { toolCallId, status } = update;
        let call = calls.get(toolCallId);
        if (!call) {
          call = { name: visible(update.title ?? "tool"), started: performance.now() };
          calls.set(toolCallId, call);
          yield { type: "tool-start", call: { id: toolCallId, name: call.name, input: {} } };
        }
        if (status === "completed" || status === "failed") {
          const durationMs = Math.round(performance.now() - call.started);
          yield { type: "tool-end", callId: toolCallId, name: call.name, isError: status === "failed", durationMs };
        }
      }
    }
  } catch (error) {
    stop();
    await exited;
    const said = redact(errors.trim().split("\n").slice(-3).join("\n"));
    const reason = redact((error as Error).message);
    yield signal.aborted ? { type: "cancelled" } : { type: "failed", reason: `${runtime.name}: ${reason}${said ? `\n${said}` : ""}` };
  } finally {
    signal.removeEventListener("abort", stop);
    connection.close();
    stop();
    await exited;
    rmSync(temporary, { recursive: true, force: true });
  }
}
