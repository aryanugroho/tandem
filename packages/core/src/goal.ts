import type { AgentEvent } from "./index.ts";

/** One thing a goal says must be true. A command passes when it exits 0; a claim is judged by a model that has no tools. */
export type GoalCheck = { kind: "command"; argv: string[] } | { kind: "claim"; text: string };
export type GoalResult = { passed: boolean; note: string };

export const maxGoalChecks = 5;
export const maxGoalCheckLength = 300;
// Control, formatting and blank filler characters hide text from the person who approves it.
const unseen = /[\p{Cc}\p{Cf}\p{Co}\u{E0100}-\u{E01EF}\u115F\u1160\u3164\uFFA0]/u;

/**
 * `/goal` text: one check per line or per `;`. A check that starts with `$ ` is a command (no shell: the program, then its
 * arguments); anything else is a claim. Throws what the user got wrong.
 */
export function parseGoal(input: string): GoalCheck[] {
  const items = input.split(/[\n;]/).map((item) => item.trim()).filter(Boolean);
  if (items.length === 0) throw new Error("say what the goal is, for example /goal the tests pass; $ pnpm test");
  if (items.length > maxGoalChecks) throw new Error(`a goal has up to ${maxGoalChecks} checks`);
  return items.map((item): GoalCheck => {
    if (item.length > maxGoalCheckLength) throw new Error(`a check is up to ${maxGoalCheckLength} characters`);
    if (unseen.test(item)) throw new Error("this has characters that do not show");
    const command = /^\$\s+(.+)$/.exec(item)?.[1];
    return command ? { kind: "command", argv: command.split(/\s+/) } : { kind: "claim", text: item };
  });
}

/** The line a check is shown as. */
export const showCheck = (check: GoalCheck) => (check.kind === "command" ? `$ ${check.argv.join(" ")}` : check.text);

export type GoalState = {
  goalId: string;
  text: string;
  checks: GoalCheck[];
  planId: string | undefined;
  /** From the last check, or null before the first one. */
  results: GoalResult[] | null;
  /** The user took it as unmet, so the run may end without it. */
  accepted: boolean;
};

/** What the goals of a conversation stand at, from its events. */
export function goalsOf(events: AgentEvent[]): GoalState[] {
  const goals = new Map<string, GoalState>();
  for (const event of events) {
    if (event.type === "goal") goals.set(event.goalId, { goalId: event.goalId, text: event.text, checks: event.checks, planId: event.planId, results: null, accepted: false });
    else if (event.type === "goal-check" && goals.has(event.goalId)) goals.get(event.goalId)!.results = event.results;
    else if (event.type === "goal-answer" && goals.has(event.goalId)) goals.get(event.goalId)!.accepted = true;
  }
  return [...goals.values()];
}

/** A goal is met when its last check passed everything. A run with a goal is complete only when it is met or the user accepted it as unmet. */
export const goalMet = (goal: GoalState) => goal.results !== null && goal.results.length === goal.checks.length && goal.results.every((result) => result.passed);
export const goalSettled = (goal: GoalState) => goalMet(goal) || goal.accepted;
