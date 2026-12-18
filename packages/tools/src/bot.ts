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

// shortcut: tools are told apart by the words of their name, so a generic one (run a query) can only ask;
// when servers declare what a call does, decide on that.
const neverWords = new Set("delete remove destroy drop purge truncate wipe erase revoke rotate pay charge refund transfer payout withdraw purchase buy".split(" "));
const secretWords = new Set("secret secrets credential credentials password token tokens key keys".split(" "));
// A server that calls one of these read-only is not taken at its word.
const actingWords = new Set("merge deploy publish release approve submit send post reply comment create update push write".split(" "));

const wordsOf = (tool: string) => tool.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);

const own = (branch: unknown) => typeof branch === "string" && branch.startsWith(botBranch) && !branch.includes("..");

function ownWork(tool: string, input: unknown): boolean {
  const args = (input ?? {}) as { branch?: unknown; head?: unknown; draft?: unknown };
  if (tool === "create_pull_request") return args.draft === true && own(args.head);
  return (tool === "push_files" || tool === "create_or_update_file" || tool === "create_branch") && own(args.branch);
}

/** The broker's answer for one call to an MCP tool by Tandem Bot. */
export function botGate(rules: BotRules, tool: string, writes: boolean, input: unknown): BotGate {
  const words = wordsOf(tool);
  if (words.some((word) => neverWords.has(word))) return "deny";
  if (writes && words.some((word) => secretWords.has(word))) return "deny";
  if (ownWork(tool, input)) return rules.ownBranches === "own" ? "allow" : "ask";
  if (writes || words.some((word) => actingWords.has(word))) return rules.outward === "never" ? "deny" : "ask";
  return rules.read === "own" ? "allow" : "ask";
}
