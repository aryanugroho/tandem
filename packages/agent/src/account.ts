import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { QuotaWindow } from "@tandem/core";
import { agentProfile, commandEnvironment, type Policy, redact } from "@tandem/tools";
import { findProgram, type PreparedRuntime } from "./acp.ts";
import { killTree } from "./process.ts";

export const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});
export const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** What one question to an agent's own commands needs: the agent, the folders it may see, and when to give up. */
export type OwnOptions = { runtime: PreparedRuntime; policy: Policy; signal: AbortSignal; env?: NodeJS.ProcessEnv; sandbox?: string };

/** Who an agent is signed in as. `error` says why that could not be told, when it could not. */
export type Account = { signedIn: boolean; email?: string; error?: string };

/** Runs one of an agent's own commands in its sandbox and profile, and returns what it printed and how it ended. */
async function runOwn(command: string[] | undefined, options: OwnOptions): Promise<{ code: number | null; out: string; error?: string }> {
  const { runtime, policy, signal, env = process.env, sandbox = "/usr/bin/sandbox-exec" } = options;
  const [name = "", ...args] = command ?? [];
  if (!name) return { code: null, out: "", error: `${runtime.name} cannot do that` };
  const program = findProgram(name, env);
  if (!program) return { code: null, out: "", error: `${runtime.name} is not installed. To add it: ${runtime.install}` };
  const temporary = mkdtempSync(path.join(tmpdir(), "tandem-own-"));
  try {
    mkdirSync(runtime.profile, { recursive: true, mode: 0o700 });
    const environment: NodeJS.ProcessEnv = { ...commandEnvironment(env, temporary), ...runtime.env };
    if ("variable" in runtime.moveWith) environment[runtime.moveWith.variable] = runtime.profile;
    const argv = runtime.bare ? [program, ...args] : [sandbox, "-p", agentProfile(policy, temporary, runtime, env["HOME"] ?? homedir()), program, ...args];
    const child = spawn(argv[0]!, argv.slice(1), { cwd: temporary, env: environment, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    return await new Promise((resolve) => {
      let out = "";
      let errors = "";
      let done = false;
      const finish = (answer: { code: number | null; out: string; error?: string }) => {
        if (done) return;
        done = true;
        signal.removeEventListener("abort", onAbort);
        resolve(answer);
      };
      const onAbort = () => (killTree(child), finish({ code: null, out, error: "it did not answer in time" }));
      signal.addEventListener("abort", onAbort, { once: true });
      child.on("error", () => finish({ code: null, out, error: "it could not be started" }));
      child.stdout.on("data", (chunk: Buffer) => (out = (out + chunk.toString()).slice(0, 20_000)));
      child.stderr.on("data", (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-2000)));
      child.on("close", (code) => {
        const last = redact(errors.trim().split("\n").at(-1)!, []);
        finish({ code, out, ...(last ? { error: last } : {}) });
      });
    });
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

const anEmail = /[^\s"'<>(),;:]+@[^\s"'<>(),;:]+\.[^\s"'<>(),;:]+/;

/** Who the agent says it is signed in as, from its own status command: a clean exit and, if it names one, an email. */
export async function readAccount(options: OwnOptions): Promise<Account> {
  const run = await runOwn(options.runtime.status, options);
  const email = anEmail.exec(run.out)?.[0];
  return { signedIn: run.code === 0 && !/"loggedIn"\s*:\s*false|not (signed|logged) in/i.test(run.out), ...(email ? { email } : {}), ...(run.error ? { error: run.error } : {}) };
}

/** Has the agent sign out of Tandem's profile of it, with its own command. */
export async function signOut(options: OwnOptions): Promise<{ error?: string }> {
  const run = await runOwn(options.runtime.signOut, options);
  return run.code === 0 ? {} : { error: run.error ?? "it did not sign out" };
}

/**
 * The plan windows in an agent's `usage --json` answer: a group of models each has a five hour and a weekly one. Where groups
 * differ, the one used most is kept, as it is the one that stops the user first. Only numbers and dates are taken from it.
 */
export function usageWindows(out: string): QuotaWindow[] {
  let answer: unknown;
  try {
    answer = JSON.parse(out);
  } catch {
    return [];
  }
  const groups = record(record(record(answer)["command"])["data"])["groups"];
  const worst = new Map<string, QuotaWindow>();
  for (const group of Array.isArray(groups) ? groups : []) {
    const buckets = record(group)["buckets"];
    for (const bucket of Array.isArray(buckets) ? buckets : []) {
      const each = record(bucket);
      const kind = each["window"] === "5h" ? "five_hour" : each["window"] === "weekly" ? "seven_day" : null;
      const remaining = number(each["remaining_fraction"]);
      if (kind === null || remaining === null) continue;
      const used = Math.min(1, Math.max(0, 1 - remaining));
      const reset = typeof each["reset_time"] === "string" ? Date.parse(each["reset_time"]) : Number.NaN;
      if (!(used <= (worst.get(kind)?.used ?? -1))) worst.set(kind, { kind, used, resetsAt: Number.isNaN(reset) ? null : reset, blocked: used >= 1 });
    }
  }
  return [...worst.values()];
}

/** The plan windows from the agent's own usage command: nothing is sent to the model, nothing is billed. */
export async function readUsage(options: OwnOptions): Promise<{ windows: QuotaWindow[]; error?: string }> {
  const run = await runOwn(options.runtime.usage, options);
  const windows = usageWindows(run.out);
  return windows.length ? { windows } : { windows, error: run.error ?? "it reported no plan window" };
}
