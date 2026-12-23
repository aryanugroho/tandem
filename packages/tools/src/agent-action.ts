import path from "node:path";
import { decide, type Action, type Decision, type Policy } from "./policy.ts";

/** Something an outside agent asks to do with its own tools, in the words of the Agent Client Protocol. */
export type AgentAction = {
  kind: string | null | undefined;
  files: string[];
  /** The shell command, when that is all it asks for. */
  command?: string | undefined;
  cwd: string;
  /** One of Tandem's tools, which goes through the broker itself when it runs. */
  tandemTool: boolean;
};

const word = /(?:[\w@%+=:,./^-]|'[^']*'|"[^"$`\\!]*")+/y;
const joint = /\s*(?:&&|\|\|?|;)\s*|\s+/y;

/**
 * The commands of a shell line, or null for one that holds anything but plain words, quotes without substitution, and commands
 * joined by `&&`, `||`, `|` or `;`. Null means "ask", so what this does not know is never let through.
 */
export function plainCommands(line: string): string[][] | null {
  // Where the output goes changes nothing on disk.
  const text = line.replace(/\s+(?:2>&1|[12&]?>\s*\/dev\/null)(?=\s|$)/g, "").trim();
  const commands: string[][] = [[]];
  let at = 0;
  while (at < text.length) {
    word.lastIndex = at;
    const found = word.exec(text)?.[0];
    if (found === undefined) return null;
    commands.at(-1)!.push(found.replace(/'([^']*)'|"([^"]*)"/g, (quoted) => quoted.slice(1, -1)));
    at += found.length;
    joint.lastIndex = at;
    const between = joint.exec(text)?.[0] ?? "";
    if (between.includes("\n")) return null;
    if (between.trim()) commands.push([]);
    at += between.length;
  }
  // `NAME=value program` runs the program with other settings, and an empty command is a line cut in half.
  return commands.every(([program]) => program && !program.includes("=")) ? commands : null;
}

// An outside agent has the network, so what fetches or sends packages asks here, as a command with network does for Tandem's own tools.
const online = new Set(["gh", "hub", "npx", "pnpx", "bunx", "uvx", "docker", "brew"]);
const interpreter = /^(node|bun|deno|python[\d.]*|ruby|perl|php|awk|gawk)$/;
const inline = /^(-[a-zA-Z]*[ecpr]|--eval|--print|eval)$/;
const fetches = /^(i|ci|install|add|dlx|update|upgrade|publish|login|deploy)$/;

/**
 * What an outside agent may do when it asks. Its sandbox is the hard limit; this only decides which questions reach the user.
 */
export function decideAgent({ kind, files, command, cwd, tandemTool }: AgentAction, policy: Policy): Decision {
  if (kind === "execute" && policy.asks?.commands === "never") return { kind: "deny", reason: "running commands is turned off in Settings" };
  if (kind === "fetch" && policy.asks?.network === "never") return { kind: "deny", reason: "the network is turned off in Settings" };
  const verdict = (action: Action) => decide("executor", action, policy).kind;
  const writes = kind === "edit" ? files.map((file) => verdict({ type: "write", path: file })) : [];
  if (writes.includes("deny")) return { kind: "deny", reason: "this file is never changed" };
  const ask: Decision = { kind: "ask", reason: "the agent asks before it acts" };
  const allow: Decision = { kind: "allow", byMode: true };
  const mode = policy.mode?.();
  if (mode === undefined) return ask;
  if (mode === "bypass" || tandemTool) return allow;
  if (mode === "manual") return ask;
  if (kind === "read" || kind === "search" || kind === "think") return files.every((file) => verdict({ type: "read", path: file }) === "allow") ? allow : ask;
  if (kind === "edit") return writes.length > 0 && writes.every((each) => each === "allow") ? allow : ask;
  const commands = kind === "execute" && command !== undefined ? plainCommands(command) : null;
  const fine = commands?.every((argv) => {
    const [program, ...args] = argv as [string, ...string[]];
    if (program === "cd") return args.length === 1 && verdict({ type: "read", path: path.resolve(cwd, args[0]!) }) === "allow";
    const name = path.basename(program);
    // Code written into the line could reach the network too; awk takes nothing else.
    if (online.has(name) || (interpreter.test(name) && (name.endsWith("awk") || args.some((arg) => inline.test(arg))))) return false;
    return (name === "git" || !args.some((arg) => fetches.test(arg))) && verdict({ type: "command", argv, cwd }) === "allow";
  });
  return fine ? allow : ask;
}
