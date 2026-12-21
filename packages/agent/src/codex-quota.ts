import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { QuotaWindow } from "@tandem/core";
import { agentProfile, commandEnvironment, redact } from "@tandem/tools";
import { findProgram } from "./acp.ts";
import { type Account, number, type OwnOptions, record } from "./account.ts";
import { killTree } from "./process.ts";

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
async function askCodex(options: OwnOptions, method: string): Promise<{ result: unknown } | { error: string }> {
  const { runtime, policy, signal, env = process.env, sandbox = "/usr/bin/sandbox-exec" } = options;
  const [name = "", ...args] = runtime.appServer ?? [];
  const program = name ? findProgram(name, env) : null;
  if (!program) return { error: `${runtime.name} is not installed. To add it: ${runtime.install}` };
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
      const finish = (answer: { result: unknown } | { error: string }) => {
        if (done) return;
        done = true;
        killTree(child);
        resolve(answer);
      };
      const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
      signal.addEventListener("abort", () => finish({ error: "it did not answer in time" }), { once: true });
      // A pipe that closed while writing means the agent stopped.
      /* v8 ignore next -- @preserve */
      child.stdin.on("error", () => finish({ error: "it stopped before it answered" }));
      child.on("error", () => finish({ error: "it could not be started" }));
      child.on("close", () => finish({ error: redact(errors.trim().split("\n").at(-1)!, []) || "it stopped before it answered" }));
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
          if (message.error) finish({ error: redact(String(message.error.message ?? "it refused"), []).slice(0, 300) });
          else if (message.id === 1) {
            send({ jsonrpc: "2.0", method: "initialized", params: {} });
            send({ jsonrpc: "2.0", id: 2, method, params: {} });
          } else if (message.id === 2) {
            finish({ result: message.result });
          }
        }
      });
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "tandem", version: "1" } } });
    });
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

/** The plan windows, as the app server reports them. */
export async function readCodexQuota(options: OwnOptions): Promise<{ windows: QuotaWindow[]; error?: string }> {
  const answer = await askCodex(options, "account/rateLimits/read");
  if ("error" in answer) return { windows: [], error: answer.error };
  const windows = codexWindows(answer.result);
  return windows.length ? { windows } : { windows, error: "it reported no plan window (an API key has none)" };
}

/** Who Codex is signed in as, from the same app server. Only the kind and the email are taken from the answer. */
export async function readCodexAccount(options: OwnOptions): Promise<Account> {
  const answer = await askCodex(options, "account/read");
  if ("error" in answer) return { signedIn: false, error: answer.error };
  const account = record(record(answer.result)["account"]);
  const email = account["email"];
  return typeof account["type"] === "string" ? { signedIn: true, ...(typeof email === "string" ? { email } : {}) } : { signedIn: false };
}
