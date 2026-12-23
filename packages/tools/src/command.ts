import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Tool } from "@tandem/core";
import { canonicalPath } from "./paths.ts";
import { decide, type Policy, type Role, whyNoRule } from "./policy.ts";
import { redact } from "./redact.ts";
import { sandboxProfile } from "./sandbox.ts";
import { wrapUntrusted } from "./untrusted.ts";
import type { ApprovalRequest } from "./write.ts";

export type CommandOptions = {
  /** Resolves false when the user says no. */
  approve(request: ApprovalRequest): Promise<boolean>;
  timeoutMs?: number;
  /** This command runs without asking: a saved rule covers it, or the mode does. */
  unasked?(argv: string[], by: "rule" | "mode"): void;
  /** The program that applies the profile. Only tests replace it. */
  sandbox?: string;
};

// The user approves what they can read, so a command longer than this is refused, not cut off.
const maxShown = 2000;
const keptOutput = 30_000;

const secretVariable = /key|token|secret|passw|credential|^anthropic_|^openai|^gh_|^github_|^aws_|^tandem_|^ssh_auth_sock$/i;
// Apps opened from the Dock get a bare PATH, so the usual tool locations are added.
const toolPaths = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];

export function commandEnvironment(env: NodeJS.ProcessEnv, temporary: string): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(([name]) => !secretVariable.test(name));
  const search = [...new Set([...(env["PATH"] ?? "").split(":").filter(Boolean), ...toolPaths])];
  // Programs can tell they are confined: a sandbox cannot be applied inside a sandbox.
  return { ...Object.fromEntries(kept), PATH: search.join(":"), TMPDIR: temporary, TANDEM_SANDBOX: "1" };
}

/** The command as the user sees it: every argument's boundaries and hidden characters are visible. */
export function showCommand(argv: string[]): string {
  return argv
    .map((part) => (/^[\w@%+=:,./-]+$/.test(part) ? part : JSON.stringify(part)))
    .join(" ")
    .replace(/[^\x20-\x7e]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function argumentsOf(input: unknown): { argv: string[]; network: boolean } {
  const { argv, network = false } = (input ?? {}) as { argv?: unknown; network?: unknown };
  const strings = Array.isArray(argv) && argv.length > 0 && argv.every((part) => typeof part === "string" && !part.includes("\0"));
  if (!strings) throw new Error('"argv" must be a non-empty list of strings');
  if (typeof network !== "boolean") throw new Error('"network" must be true or false');
  return { argv: argv as string[], network };
}

type Exit = { output: string; code: number | null; timedOut: boolean };

function execute(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number, signal: AbortSignal) {
  return new Promise<Exit>((resolve, reject) => {
    signal.throwIfAborted();
    // Its own process group, so everything it started dies with it.
    const child = spawn(file, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let timedOut = false;
    const collect = (chunk: Buffer) => (output = (output + chunk.toString("utf8")).slice(-keptOutput));
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const kill = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const stop = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
    };
    signal.addEventListener("abort", kill);
    child.on("error", (error) => {
      stop();
      reject(error);
    });
    // Background children must not outlive the command they came from.
    child.on("exit", kill);
    child.on("close", (code) => {
      stop();
      resolve({ output, code, timedOut });
    });
  });
}

/** Runs programs without a shell, inside a sandbox, after the policy and the user allow it. */
export function commandTool(role: Role, policy: Policy, cwd: string, options: CommandOptions): Tool {
  const { approve, timeoutMs = 120_000, sandbox = "/usr/bin/sandbox-exec" } = options;
  return {
    name: "run_command",
    description:
      "Run one program with arguments in the project folder. There is no shell: no pipes, globs or variables. " +
      "Set network to true only when it must reach another machine.",
    parameters: {
      type: "object",
      properties: {
        argv: { type: "array", items: { type: "string" }, description: "the program, then each argument" },
        network: { type: "boolean" },
      },
      required: ["argv"],
      additionalProperties: false,
    },
    async run(input, signal) {
      const { argv, network } = argumentsOf(input);
      const decision = decide(role, { type: "command", argv, cwd }, policy);
      if (decision.kind === "deny") throw new Error(decision.reason);
      if (network && policy.asks?.network === "never") throw new Error("network for commands is turned off in Settings");
      const shown = showCommand(argv);
      if (shown.length > maxShown) throw new Error("the command is too long to show for approval; put it in a script file");
      const at = decision.path!;
      if (decision.kind === "ask" || (network && policy.mode?.() !== "bypass")) {
        const reason = network ? "it needs the network" : (decision as { reason: string }).reason;
        // The preview is what gets approved, so it says whether the network is included.
        const preview = `${redact(shown)}${network ? "\n(with network access)" : ""}`;
        // A rule keeps the arguments as they are, so it is not offered for a command that carries a secret.
        const rule = !network && !whyNoRule(argv) && redact(shown) === shown ? { argv } : {};
        const request = { tool: "run_command", path: at, reason, preview, ...rule };
        if (!(await approve(request))) throw new Error("the user did not allow this command");
      } else options.unasked?.(argv, decision.byMode || network ? "mode" : "rule");
      const temporary = canonicalPath(mkdtempSync(path.join(tmpdir(), "tandem-command-")));
      try {
        const profile = sandboxProfile(policy, temporary, network);
        const env = commandEnvironment(process.env, temporary);
        const exit = await execute(sandbox, ["-p", profile, ...argv], at, env, timeoutMs, signal);
        const status = exit.timedOut ? `stopped after ${timeoutMs / 1000}s` : `exit code ${exit.code}`;
        const result = `${status}\n${wrapUntrusted(shown, redact(exit.output))}`;
        if (exit.code !== 0) throw new Error(result);
        return result;
      } finally {
        rmSync(temporary, { recursive: true, force: true });
      }
    },
  };
}
