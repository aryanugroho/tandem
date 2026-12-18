import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Runtime } from "@tandem/agent";
import { redact } from "@tandem/tools";
import { HttpError } from "./server.ts";

/** An ACP agent the user added: its command and the names of the variables it reads, never their values. */
export type CustomAgent = { name: string; command: string[]; env: string[] };

const variable = /^[A-Za-z_]\w{0,63}$/;
// Ones that would change what runs rather than how the agent signs in.
const reserved = /^(PATH|HOME|SHELL|TMPDIR|NODE_OPTIONS|DYLD_\w*|LD_\w*)$/i;
/** Splits a typed command into arguments. Quotes group; nothing else is interpreted. */
const argumentsOf = (line: string) => [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? match[3]!);

/** An agent typed into the add form, checked. */
export function agentFromForm(body: Record<string, unknown>): CustomAgent {
  const name = typeof body["name"] === "string" ? body["name"].trim() : "";
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u.test(name)) throw new HttpError(400, "give the agent a name of up to 40 letters and digits");
  const line = typeof body["command"] === "string" ? body["command"] : "";
  const command = argumentsOf(line);
  if (command.length === 0) throw new HttpError(400, "give the command that starts it");
  // env would set the very variables refused below.
  if (command[0]!.split("/").pop() === "env") throw new HttpError(400, "write the command without env, and name its variables below");
  if (redact(line) !== line) throw new HttpError(400, "this looks like it holds a secret; keep it in the Keychain and name it as a variable");
  const env = Array.isArray(body["env"]) ? body["env"].map(String).map((key) => key.trim()).filter(Boolean) : [];
  if (!env.every((key) => variable.test(key) && !reserved.test(key))) {
    throw new HttpError(400, "name the variables it reads, such as ACME_API_KEY; the values stay in the Keychain");
  }
  return { name, command, env };
}

/** A broken file is an error: an empty list would drop agents without a word. */
export function loadCustomAgents(file: string): CustomAgent[] {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as CustomAgent[]) : [];
}

export function saveCustomAgents(file: string, agents: CustomAgent[]): void {
  writeFileSync(`${file}.new`, JSON.stringify(agents, null, 2), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

export const customId = (name: string) => `custom-${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}`;

/** How an added agent runs: held to the same sandbox, with a home that is new every time. */
export function customRuntime(agent: CustomAgent, secret: (name: string) => string | undefined): Runtime {
  const values = agent.env.flatMap((name) => {
    const value = secret(name);
    return value === undefined ? [] : [[name, value] as const];
  });
  return {
    name: agent.name,
    command: agent.command,
    install: `check that "${agent.command[0]}" is on your PATH`,
    modes: ["default", "ask", "read-only"],
    env: Object.fromEntries(values),
    secrets: values.map(([, value]) => value),
    moveWith: { variable: "HOME" },
    // Nothing it writes about itself is kept for the next thread.
    fresh: true,
    signIn: "",
    securityTool: false,
    locked: [],
  };
}
