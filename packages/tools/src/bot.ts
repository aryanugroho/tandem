import { execFileSync } from "node:child_process";
import { executableFiles, executableFolders, instructionFiles } from "./protected.ts";

/** What Tandem Bot may do without asking. What it never does is not a setting. */
export type BotRules = {
  read: "own" | "ask";
  /** Pushing to its own branches and opening draft pull requests from them. */
  ownBranches: "own" | "ask";
  /** Merge, deploy, comment or send as you. */
  outward: "ask" | "never";
};

export const defaultBotRules: BotRules = { read: "own", ownBranches: "own", outward: "ask" };

export const botBranch = "tandem-bot/";

export type BotGate = "allow" | "ask" | "deny";

// shortcut: tools are told apart by the words of their name (and, for SQL, their text), so a generic one can
// only ask; when servers declare what a call does, decide on that.
const words = (list: string) => new Set(list.split(" "));
const neverWords = words("delete remove destroy drop purge truncate trash wipe erase prune revoke rotate pay refund transfer charge payout withdraw purchase buy");
// Only when the tool changes something: reading a payment or an environment is reading.
const neverWritten = words(
  "secret secrets credential credentials password token tokens key keys env envs environment variable variables " +
    "payment payments refunds transfers charges payouts purchases checkout order orders",
);
// A server that calls one of these read-only is not taken at its word.
const actingWords = words(
  "merge deploy publish release approve submit send post reply comment create update push write edit apply set add upload " +
    "forward share invite run execute trigger schedule cancel archive close open",
);

const wordsOf = (tool: string) => tool.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);

/** `owner/name` of the GitHub repository a folder was cloned from. */
export function originRepo(folder: string): string | undefined {
  try {
    const url = execFileSync("git", ["-C", folder, "remote", "get-url", "origin"], { stdio: ["ignore", "pipe", "ignore"] });
    return /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url.toString().trim())?.[1];
  } catch {
    return undefined;
  }
}

const own = (branch: unknown) => typeof branch === "string" && branch.startsWith(botBranch) && !branch.includes("..");

// What CI, an editor or an agent runs or obeys without being asked.
const running = new Set([".git", ".github", ...executableFolders, ...executableFiles, ...instructionFiles].map((name) => name.toLowerCase()));
const plain = (file: unknown) =>
  typeof file === "string" && !file.split("/").some((part) => part === ".." || running.has(part.toLowerCase()));

/** A push or draft pull request on the bot's own branch of the project's own repository. */
function ownWork(tool: string, input: unknown, repo: string | undefined): boolean {
  const args = (input ?? {}) as Record<string, unknown>;
  if (!repo || `${String(args["owner"])}/${String(args["repo"])}`.toLowerCase() !== repo.toLowerCase()) return false;
  if (tool === "create_pull_request") return args["draft"] === true && own(args["head"]);
  if (!own(args["branch"])) return false;
  if (tool === "create_branch") return true;
  if (tool === "create_or_update_file") return plain(args["path"]);
  const files = args["files"];
  return tool === "push_files" && Array.isArray(files) && files.every((file) => plain((file as { path?: unknown } | null)?.path));
}

/** The broker's answer for one call to an MCP tool by Tandem Bot. */
export function botGate(rules: BotRules, tool: string, writes: boolean, input: unknown, repo?: string): BotGate {
  const named = wordsOf(tool);
  if (named.some((word) => neverWords.has(word) || (writes && neverWritten.has(word)))) return "deny";
  const sql = named.some((word) => word === "sql" || word === "query" || word === "migration");
  if (writes && sql && /\b(drop|truncate|delete)\b/i.test(JSON.stringify(input ?? ""))) return "deny";
  if (ownWork(tool, input, repo)) return rules.ownBranches === "own" ? "allow" : "ask";
  if (writes || named.some((word) => actingWords.has(word))) return rules.outward === "never" ? "deny" : "ask";
  return rules.read === "own" ? "allow" : "ask";
}
