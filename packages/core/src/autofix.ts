import type { AgentEvent } from "./index.ts";
import { plain } from "./watch.ts";

/** What PR autofix does with a pull request: one kind of event, and the fixed words of its goal. */
export const fixKinds = ["checks", "review", "conflict"] as const;
export type FixKind = (typeof fixKinds)[number];
export const maxAttempts = 2;

/** Fixed text: a goal is never made from what a log or a comment says. */
export const fixGoals: Record<FixKind, string> = {
  checks: "the failing checks pass",
  review: "the review comment is addressed",
  conflict: "the merge conflict is resolved and the project still builds",
};

/** What `gh` says about one pull request. Every string in it came from outside. */
export type PrFacts = {
  number: number;
  title: string;
  url: string;
  author: string;
  headRef: string;
  headSha: string;
  baseRef: string;
  headRepo: string | null;
  crossRepo: boolean;
  mergeable: string;
  failing: string[];
};
export type ReviewComment = { id: number; author: string; body: string; path: string };

/** A thing to fix. `key` is what the attempts are counted on, and `title` and `detail` are for the sorter and the user, never a command. */
export type FixEvent = { key: string; kind: FixKind; pr: number; title: string; detail: string; goal: string };

const asList = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((each): each is Record<string, unknown> => typeof each === "object" && each !== null) : []);
const text = (value: unknown, max: number) => plain(value, max);
const login = (value: unknown) => text((value as { login?: unknown } | null)?.login, 80);

const failedRuns = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE"]);
const failedStates = new Set(["FAILURE", "ERROR"]);

/** The open pull requests in `gh pr list --json ...`. Anything that is not the expected shape is left out. */
export function parsePrs(json: string): PrFacts[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("gh did not answer with JSON");
  }
  return asList(parsed).flatMap((each): PrFacts[] => {
    const number = each["number"];
    if (typeof number !== "number" || !Number.isInteger(number) || number < 1) return [];
    const owner = login(each["headRepositoryOwner"]);
    const repo = text((each["headRepository"] as { name?: unknown } | null)?.name, 100);
    const failing = asList(each["statusCheckRollup"]).flatMap((check) => {
      const failed = check["__typename"] === "StatusContext" ? failedStates.has(String(check["state"])) : failedRuns.has(String(check["conclusion"]));
      return failed ? [text(check["name"] ?? check["context"], 80) || "a check"] : [];
    });
    return [
      {
        number,
        title: text(each["title"], 120),
        url: text(each["url"], 300),
        author: login(each["author"]),
        headRef: String(each["headRefName"] ?? ""),
        headSha: String(each["headRefOid"] ?? ""),
        baseRef: String(each["baseRefName"] ?? ""),
        headRepo: owner && repo ? `${owner}/${repo}` : null,
        crossRepo: each["isCrossRepository"] !== false,
        mergeable: String(each["mergeable"] ?? "UNKNOWN"),
        failing: [...new Set(failing)].sort(),
      },
    ];
  });
}

/** The top-level review comments of `gh api .../pulls/N/comments` that someone else wrote and `me` has not answered. */
export function openComments(json: string, me: string): ReviewComment[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("gh did not answer with JSON");
  }
  const all = asList(parsed);
  const mine = (comment: Record<string, unknown>) => login(comment["user"]).toLowerCase() === me.toLowerCase();
  const answered = new Set(all.filter(mine).map((comment) => comment["in_reply_to_id"]));
  return all.flatMap((comment): ReviewComment[] => {
    const id = comment["id"];
    if (typeof id !== "number" || comment["in_reply_to_id"] != null || mine(comment) || answered.has(id)) return [];
    return [{ id, author: login(comment["user"]), body: text(comment["body"], 400), path: text(comment["path"], 200) }];
  });
}

const safeBranch = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const safeName = (name: string) => safeBranch.test(name) && !name.includes("..") && !name.endsWith(".lock") && !name.endsWith("/");

/** Why a pull request is not fixed on its own, or null when it may be. Decided here, from fields, never from a sorter's word. */
export function whyNotFixed(pr: PrFacts, me: string, repo: string): string | null {
  if (pr.crossRepo) return "it comes from a fork";
  if (pr.author === "" || pr.author.toLowerCase() !== me.toLowerCase()) return "it is not yours";
  if (pr.headRepo === null || pr.headRepo.toLowerCase() !== repo.toLowerCase()) return "its branch is not in this project's repository";
  if (!safeName(pr.headRef) || !safeName(pr.baseRef)) return "its branch name is not one Tandem pushes to";
  if (pr.headRef === pr.baseRef) return "its branch is the base";
  if (!/^[0-9a-f]{40}$/.test(pr.headSha)) return "it has no commit to start from";
  return null;
}

/** The three kinds of thing to fix on a pull request. Review comments are the ones in `comments`. */
export function fixesFor(pr: PrFacts, comments: ReviewComment[]): FixEvent[] {
  const events: FixEvent[] = [];
  if (pr.mergeable === "CONFLICTING") {
    events.push({ key: `${pr.number}:conflict`, kind: "conflict", pr: pr.number, title: "Merge conflict", detail: pr.title, goal: fixGoals.conflict });
  }
  if (pr.failing.length > 0) {
    // Named by its checks, not by the commit: the same failure after a push is the same event, so the attempts add up.
    const names = pr.failing.join(", ");
    events.push({ key: `${pr.number}:checks:${names}`.slice(0, 300), kind: "checks", pr: pr.number, title: `Check failed: ${names}`.slice(0, 200), detail: pr.title, goal: fixGoals.checks });
  }
  for (const comment of comments) {
    events.push({ key: `${pr.number}:review:${comment.id}`, kind: "review", pr: pr.number, title: `Review comment by ${comment.author}${comment.path ? ` on ${comment.path}` : ""}`, detail: comment.body, goal: fixGoals.review });
  }
  return events;
}

export const fixStates = ["pushed", "declined", "unmet", "failed", "stuck", "skipped"] as const;
export type FixState = (typeof fixStates)[number];
/** What autofix noted, from the events of the bot's chat. */
export type FixRecord = { key: string; pr: number; kind: FixKind; title: string; state: FixState; note: string; commits: string[]; at: number };

export const fixRecords = (stored: { at: number; event: AgentEvent }[]): FixRecord[] =>
  stored.flatMap(({ at, event }) => (event.type === "autofix" ? [{ key: event.key, pr: event.pr, kind: event.kind, title: event.title, state: event.state, note: event.note, commits: event.commits, at }] : []));

/** `declined`, `skipped` and `stuck` end an event; `unmet`, `failed` and `pushed` are attempts: a push that did not cure it is tried again, once. */
export function fixStanding(records: FixRecord[], key: string): { attempts: number; over: boolean } {
  const mine = records.filter((record) => record.key === key);
  return {
    attempts: mine.filter((record) => record.state === "unmet" || record.state === "failed" || record.state === "pushed").length,
    over: mine.some((record) => record.state === "declined" || record.state === "skipped" || record.state === "stuck"),
  };
}
