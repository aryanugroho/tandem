import path from "node:path";
import type { BotRules, PermissionMode } from "@tandem/core";
import { isNeverRead } from "./never-read.ts";
import { canonicalPath, isInside } from "./paths.ts";
import { executableFiles, executableFolders, instructionFiles } from "./protected.ts";

export type Role = "coordinator" | "executor" | "researcher" | "analyst" | "reviewer";

export type Folder = { path: string; access: "rw" | "ro"; trusted: boolean };

/** A saved "allow this exact command" rule. */
export type CommandRule = { argv: string[] };

export type Policy = {
  folders: Folder[];
  rules: CommandRule[];
  allowedHosts: string[];
  /** Tandem's own data: the launch token there would let an agent approve itself. */
  denied?: string[];
  /** The mode of the chat or thread, read at each use so that a switch reaches a turn already running. Tandem Bot has none. */
  mode?: () => PermissionMode;
  /** What the user blocked in Settings, in every mode. */
  asks?: { outsideWrites: "ask" | "never"; commands: "ask" | "never"; network: "ask" | "never" };
  /** Folders where every write asks, such as saved memory. */
  guarded?: string[];
  /** Writable folders that only Tandem's file tools may change, one asked write at a time: commands and outside agents may not. */
  fileToolsOnly?: string[];
  /** Folders nobody reaches except through a project folder listed inside them: threads' worktrees. */
  closed?: string[];
  /** Set for a thread that works in a git worktree, so its commands can commit there. */
  worktree?: { path: string; common: string; admin: string; branch: string };
  /** Set when Tandem Bot is acting: no saved rule counts, and what it never does is refused. */
  bot?: BotRules;
  /** Set for a fix of a pull request: the thread never pushes, merges or talks to GitHub. Tandem asks the user and pushes itself. */
  noPush?: boolean;
};

export function isDenied(policy: Policy, target: string): boolean {
  return (policy.denied ?? []).some((folder) => isInside(canonicalPath(folder), target));
}

function isClosed(policy: Policy, target: string, folder: Folder | undefined): boolean {
  return (policy.closed ?? [])
    .map((closed) => canonicalPath(closed))
    .some((closed) => isInside(closed, target) && !(folder && isInside(closed, folder.path)));
}

export type Action =
  | { type: "read"; path: string }
  | { type: "write"; path: string }
  | { type: "delete"; path: string; checkpointed: boolean }
  | { type: "command"; argv: string[]; cwd: string }
  | { type: "network"; host: string };

export type Decision =
  /** `byMode`: nobody was asked and no saved rule covers it; the mode let it through. */
  | { kind: "allow"; path?: string; byMode?: true }
  /** `routine`: ordinary work, which Auto does on its own. */
  | { kind: "ask"; reason: string; path?: string; routine?: true }
  | { kind: "deny"; reason: string };

const readOnlyRoles = new Set<Role>(["researcher", "analyst", "reviewer"]);

// No saved rule covers these: they delete, escalate, move data off the machine or wrap another command.
const alwaysAskPrograms = new Set([
  "rm", "rmdir", "dd", "sudo", "su", "doas", "env", "xargs", "eval",
  "sh", "bash", "zsh", "fish", "dash", "ksh", "csh", "tcsh", "osascript", "security",
  "nice", "nohup", "timeout", "time", "command", "exec", "caffeinate", "stdbuf", "script", "arch", "sandbox-exec",
  "curl", "wget", "ssh", "scp", "sftp", "rsync", "nc",
]);

// git subcommands that neither rewrite history nor push.
const ruleSafeGit = new Set(["status", "diff", "log", "show", "rev-parse", "ls-files", "blame", "add", "commit"]);

const executableConfig = new Set([".git", ...executableFolders, ...executableFiles]);
const instructions = new Set(instructionFiles);

function folderFor(folders: Folder[], target: string): Folder | undefined {
  // The deepest folder wins, so a read-only folder nested in a writable one stays read-only.
  return folders
    .map((folder) => ({ ...folder, path: canonicalPath(folder.path) }))
    .filter((folder) => isInside(folder.path, target))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

/** Why no saved rule may ever cover this command, or null when one may. */
export function whyNoRule(argv: string[]): string | null {
  const [program = "", ...args] = argv;
  const name = path.basename(program);
  if (alwaysAskPrograms.has(name)) return `${name} always needs approval`;
  if (name === "git" && (!ruleSafeGit.has(args[0] ?? "") || args.includes("--amend"))) return "this git command always needs approval";
  if (args.some(isNeverRead)) return "the command names a file that is never read";
  return null;
}

/** Why Auto leaves this command to the user, or null: what no rule may cover, and other ways to delete. */
function whyNotAuto(argv: string[]): string | null {
  const [program = "", ...args] = argv;
  const name = path.basename(program);
  if (["unlink", "shred", "truncate"].includes(name)) return `${name} always needs approval`;
  if (name === "find" && args.some((arg) => /^-(delete|exec|ok)/.test(arg))) return "this find command changes files";
  return whyNoRule(argv);
}

const botGit = new Set("status diff log show rev-parse ls-files blame add commit fetch push switch branch merge-base".split(" "));
const losesWork = /^(-[a-zA-Z]*[fdDC][a-zA-Z]*|--force.*|--delete|--mirror|--prune.*|--discard-changes|--amend)$/;

const looksGit = new Set("status diff log show rev-parse ls-files blame merge-base".split(" "));
/** A git command that only reads, the one kind of command the bot may run in a folder it only looks at. */
function looksOnly(argv: string[]): boolean {
  const args = argv.slice(1);
  const rest = args[0] === "-C" ? args.slice(2) : args;
  return path.basename(argv[0]!) === "git" && looksGit.has(rest[0]!) && !rest.some((arg) => /^(--output|-o|--ext-diff|--textconv)/.test(arg));
}

// No answer from the user lets the bot delete data, change secrets or hide what it runs.
function whyNotForBot(argv: string[]): string | null {
  const [program = "", ...args] = argv;
  const name = path.basename(program);
  if (alwaysAskPrograms.has(name) || name === "unlink" || name === "shred" || name === "truncate") return `Tandem Bot never runs ${name}`;
  if (/^(node|bun|deno|python[\d.]*|ruby|perl|php)$/.test(name) && args.some((arg) => /^(-[a-zA-Z]*[ecpr]|--eval|--print|eval)$/.test(arg))) {
    return "Tandem Bot never runs code written into the command";
  }
  if (name !== "git") {
    return args.some((arg) => /^((-X|--method=)?delete|remove|rm|destroy|secrets?|env)$/i.test(arg))
      ? "Tandem Bot never deletes data or changes secrets"
      : null;
  }
  const [verb = "", ...rest] = args[0] === "-C" ? args.slice(2) : args;
  const loses = rest.some((arg) => losesWork.test(arg) || (verb === "push" && /^[+:]/.test(arg)));
  return botGit.has(verb) && !loses ? null : "Tandem Bot runs only git commands that keep history and local work";
}

// What a thread that fixes a pull request may not do, whoever asks and whatever it read: the push is Tandem's, after the user's yes.
function whyNotForFix(argv: string[]): string | null {
  const [program = "", ...args] = argv;
  const name = path.basename(program);
  if (name === "gh" || name === "hub") return "a fix does not talk to GitHub: Tandem pushes, after you say yes";
  const refused = "a fix does not push or change where git sends things: Tandem pushes, after you say yes";
  // `git-push` and the like are programs of their own.
  if (name.startsWith("git-")) return refused;
  if (name !== "git") return null;
  // Options before the verb are git's own: `-c alias.x=!cmd` and `--exec-path` would run another program under git's name.
  // `-C` takes the next word whatever it looks like, so `-C -C push` has the verb `push`.
  let at = 0;
  while (args[at]?.startsWith("-")) {
    if (/^(-c|--exec-path|--config-env)/.test(args[at]!)) return refused;
    at += args[at] === "-C" ? 2 : 1;
  }
  return /^(push|remote|config|send-pack|credential|submodule|clone|fetch|pull)$/.test(args[at] ?? "") ? refused : null;
}

function decideCommand(argv: string[], cwd: string, policy: Policy): Decision {
  const [program] = argv;
  if (!program) return { kind: "deny", reason: "empty command" };
  const directory = canonicalPath(cwd);
  if (isDenied(policy, directory)) return { kind: "deny", reason: "Tandem's own data is off limits" };
  const folder = folderFor(policy.folders, directory);
  if (!folder || isClosed(policy, directory, folder)) {
    return { kind: "deny", reason: "working directory is outside the project folders" };
  }
  const ask = (reason: string): Decision => ({ kind: "ask", reason, path: directory });
  if (policy.asks?.commands === "never") return { kind: "deny", reason: "running commands is turned off in Settings" };
  const never = policy.noPush && whyNotForFix(argv);
  if (never) return { kind: "deny", reason: never };
  const forbidden = policy.bot && whyNotForBot(argv);
  if (forbidden) return { kind: "deny", reason: forbidden };
  if (policy.bot && folder.access === "ro" && !looksOnly(argv)) return { kind: "deny", reason: "Tandem Bot only looks in this folder" };
  const askFirst = whyNoRule(argv);
  if (askFirst) return ask(askFirst);
  const saved = !policy.bot && policy.rules.some(
    (rule) => rule.argv.length === argv.length && rule.argv.every((part, index) => part === argv[index]),
  );
  if (saved) return { kind: "allow", path: directory };
  const risky = whyNotAuto(argv);
  return risky ? ask(risky) : { kind: "ask", reason: "running commands needs approval", path: directory, routine: true };
}

/**
 * What one tool call may do. Commands are argument vectors and must be spawned without a shell.
 * For file actions, do the I/O on the returned `path`.
 */
export function decide(role: Role, action: Action, policy: Policy): Decision {
  const decision = withoutMode(role, action, policy);
  const mode = policy.mode?.();
  // A mode only answers questions. What is refused stays refused.
  if (decision.kind !== "ask" || !(mode === "bypass" || (mode === "auto" && decision.routine))) return decision;
  return { kind: "allow", byMode: true, ...(decision.path === undefined ? {} : { path: decision.path }) };
}

function withoutMode(role: Role, action: Action, policy: Policy): Decision {
  if (readOnlyRoles.has(role) && action.type !== "read" && action.type !== "network") {
    return { kind: "deny", reason: `${role} is read-only` };
  }
  if (action.type === "network") {
    return policy.allowedHosts.includes(action.host.toLowerCase())
      ? { kind: "allow" }
      : { kind: "ask", reason: `${action.host} is not an allowed host` };
  }
  if (action.type === "command") return decideCommand(action.argv, action.cwd, policy);

  const target = canonicalPath(action.path);
  if (isNeverRead(target) || isNeverRead(action.path)) {
    return { kind: "deny", reason: "this file is never read or changed" };
  }
  if (isDenied(policy, target)) return { kind: "deny", reason: "Tandem's own data is off limits" };
  const folder = folderFor(policy.folders, target);
  if (isClosed(policy, target, folder)) return { kind: "deny", reason: "another thread's worktree is off limits" };
  if (action.type === "delete" && policy.bot) return { kind: "deny", reason: "Tandem Bot never deletes data" };
  if (action.type === "read") {
    return folder ? { kind: "allow", path: target } : { kind: "deny", reason: "outside the project folders" };
  }
  if (!folder) {
    if (policy.asks?.outsideWrites === "never") return { kind: "deny", reason: "writing outside the project folders is turned off in Settings" };
    return { kind: "ask", reason: "writing outside the project folders", path: target };
  }
  if (folder.access === "ro") return { kind: "deny", reason: "this folder is read-only" };
  // Case-folded: a folder that does not exist yet keeps the case it was asked for.
  const guarded = (policy.guarded ?? [])
    .map((memory) => canonicalPath(memory).toLowerCase())
    .find((memory) => isInside(memory, target.toLowerCase()));
  if (guarded !== undefined) {
    if (path.basename(guarded) === "attachments") return { kind: "deny", reason: "attached files stay as they were attached" };
    // What is remembered is loaded as instructions, so it is added where all of it is shown.
    if (path.basename(guarded) === "memory" || path.relative(guarded, target.toLowerCase()).split(path.sep)[1] === "memory") {
      return { kind: "deny", reason: "memory is changed with the remember tool or in Settings" };
    }
    return { kind: "ask", reason: "saved memory is read by every later conversation", path: target };
  }
  if (!folder.trusted) return { kind: "ask", reason: "this folder is not trusted", path: target };
  const inside = path.relative(folder.path, target).toLowerCase().split(path.sep);
  if (inside.some((segment) => executableConfig.has(segment))) {
    return { kind: "ask", reason: "this file can run commands", path: target };
  }
  if (instructions.has(inside.at(-1)!)) {
    return { kind: "ask", reason: "this file tells agents how to behave", path: target };
  }
  if (policy.bot && inside.includes(".github")) return { kind: "ask", reason: "this file can run in CI", path: target };
  if (policy.bot && !(policy.worktree && isInside(canonicalPath(policy.worktree.path), target))) return { kind: "ask", reason: "Tandem Bot asks before it changes your checkout", path: target };
  if (action.type === "delete" && !action.checkpointed) {
    return { kind: "ask", reason: "deleting without a checkpoint", path: target };
  }
  if (policy.mode?.() === "manual") return { kind: "ask", reason: "Manual mode asks before every write", path: target };
  return { kind: "allow", path: target };
}
