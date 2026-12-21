import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { QuotaWindow } from "@tandem/core";
import { agentProfile, commandEnvironment, type Policy, redact } from "@tandem/tools";
import { findProgram, type PreparedRuntime } from "./acp.ts";
import { killTree } from "./process.ts";

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});
const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/**
 * The plan windows in a Codex `account/rateLimits/read` answer. A window is the 5 hour or the weekly one by its length;
 * one with no known length keeps its place (first, second). Only numbers are taken from it, never its text.
 */
export function codexWindows(result: unknown): QuotaWindow[] {
  const limits = record(record(result)["rateLimits"]);
  const windows = new Map<string, QuotaWindow>();
  for (const [place, fallback] of [["primary", "five_hour"], ["secondary", "seven_day"]] as const) {
    const each = record(limits[place]);
    const used = number(each["usedPercent"]);
    if (used === null) continue;
    const minutes = number(each["windowDurationMins"]);
    const kind = minutes !== null && Math.abs(minutes - 300) <= 1 ? "five_hour" : minutes !== null && Math.abs(minutes - 10_080) <= 1 ? "seven_day" : fallback;
    const resets = number(each["resetsAt"]);
    if (!windows.has(kind)) windows.set(kind, { kind, used: Math.min(1, Math.max(0, used / 100)), resetsAt: resets !== null && resets > 0 && resets < 1e11 ? resets * 1000 : null, blocked: used >= 100 });
  }
  return [...windows.values()];
}

/**
 * Asks the agent's own app server for its plan windows: one JSON-RPC question, no prompt, nothing billed. It runs in the same
 * sandbox and profile as the agent, in an empty folder.
 */
export async function readCodexQuota(options: { runtime: PreparedRuntime; policy: Policy; signal: AbortSignal; env?: NodeJS.ProcessEnv; sandbox?: string }): Promise<{ windows: QuotaWindow[]; error?: string }> {
  const { runtime, policy, signal, env = process.env, sandbox = "/usr/bin/sandbox-exec" } = options;
  const [name = "", ...args] = runtime.appServer ?? [];
  const program = name ? findProgram(name, env) : null;
  if (!program) return { windows: [], error: `${runtime.name} is not installed. To add it: ${runtime.install}` };
  const temporary = mkdtempSync(path.join(tmpdir(), "tandem-quota-"));
  try {
    mkdirSync(runtime.profile, { recursive: true, mode: 0o700 });
    const environment: NodeJS.ProcessEnv = { ...commandEnvironment(env, temporary), ...runtime.env };
    if ("variable" in runtime.moveWith) environment[runtime.moveWith.variable] = runtime.profile;
    const profile = agentProfile(policy, temporary, runtime, env["HOME"] ?? homedir());
    const child = spawn(sandbox, ["-p", profile, program, ...args], { cwd: temporary, env: environment, detached: true, stdio: "pipe" });
    return await new Promise((resolve) => {
      let buffer = "";
      let errors = "";
      let done = false;
      const finish = (answer: { windows: QuotaWindow[]; error?: string }) => {
        if (done) return;
        done = true;
        killTree(child);
        resolve(answer);
      };
      const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
      signal.addEventListener("abort", () => finish({ windows: [], error: "it did not answer in time" }), { once: true });
      // A pipe that closed while writing means the agent stopped.
      /* v8 ignore next -- @preserve */
      child.stdin.on("error", () => finish({ windows: [], error: "it stopped before it answered" }));
      child.on("error", () => finish({ windows: [], error: "it could not be started" }));
      child.on("close", () => finish({ windows: [], error: redact(errors.trim().split("\n").at(-1)!, []) || "it stopped before it answered" }));
      child.stderr.on("data", (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-2000)));
      child.stdout.on("data", (chunk: Buffer) => {
        buffer += chunk.toString();
        for (let end = buffer.indexOf("\n"); end !== -1; end = buffer.indexOf("\n")) {
          const line = buffer.slice(0, end).trim();
          buffer = buffer.slice(end + 1);
          let message: { id?: number; method?: string; error?: { message?: string }; result?: unknown };
          try {
            message = JSON.parse(line) as typeof message;
          } catch {
            continue;
          }
          // What the server asks of us itself is not an answer.
          if (message.method !== undefined) continue;
          if (message.error) finish({ windows: [], error: redact(String(message.error.message ?? "it refused"), []).slice(0, 300) });
          else if (message.id === 1) {
            send({ jsonrpc: "2.0", method: "initialized", params: {} });
            send({ jsonrpc: "2.0", id: 2, method: "account/rateLimits/read", params: {} });
          } else if (message.id === 2) {
            const windows = codexWindows(message.result);
            finish(windows.length ? { windows } : { windows, error: "it reported no plan window (an API key has none)" });
          }
        }
      });
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "tandem", version: "1" } } });
    });
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
