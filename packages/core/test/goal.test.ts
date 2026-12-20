import { describe, expect, it } from "vitest";
import { type AgentEvent, goalMet, goalSettled, goalsOf, parseGoal, showCheck } from "../src/index.ts";

describe("parsing /goal", () => {
  it("makes one check per line or semicolon, commands from `$ `, claims from the rest", () => {
    expect(parseGoal("the restore bug is gone; $ pnpm test --run\n  \n$   git   diff --check")).toEqual([
      { kind: "claim", text: "the restore bug is gone" },
      { kind: "command", argv: ["pnpm", "test", "--run"] },
      { kind: "command", argv: ["git", "diff", "--check"] },
    ]);
    // A dollar sign inside a claim is not a command.
    expect(parseGoal("$5 limit stays")).toEqual([{ kind: "claim", text: "$5 limit stays" }]);
  });

  it("says what is wrong", () => {
    expect(() => parseGoal("  ; \n")).toThrow("say what the goal is");
    expect(() => parseGoal("a;b;c;d;e;f")).toThrow("up to 5 checks");
    expect(() => parseGoal("x".repeat(301))).toThrow("up to 300 characters");
    expect(() => parseGoal("hidden\u202Etext")).toThrow("do not show");
  });

  it("shows each check as it was written", () => {
    expect(parseGoal("works; $ pnpm test").map(showCheck)).toEqual(["works", "$ pnpm test"]);
  });
});

describe("where a goal stands", () => {
  const goal: AgentEvent = { type: "goal", goalId: "g1", text: "x", checks: parseGoal("a; $ b"), planId: "p1" };
  const standing = (...events: AgentEvent[]) => goalsOf([goal, ...events])[0]!;

  it("is open before a check, met only when every check passed, and settled by acceptance too", () => {
    expect(goalMet(standing())).toBe(false);
    const failed = standing({ type: "goal-check", goalId: "g1", results: [{ passed: true, note: "" }, { passed: false, note: "exit 1" }] });
    expect(goalMet(failed)).toBe(false);
    expect(goalSettled(failed)).toBe(false);
    expect(goalSettled(standing({ type: "goal-check", goalId: "g1", results: [{ passed: true, note: "" }, { passed: false, note: "" }] }, { type: "goal-answer", goalId: "g1" }))).toBe(true);
    // The newest check replaces the one before.
    const met = standing({ type: "goal-check", goalId: "g1", results: [{ passed: false, note: "" }, { passed: false, note: "" }] }, { type: "goal-check", goalId: "g1", results: [{ passed: true, note: "" }, { passed: true, note: "" }] });
    expect(goalMet(met)).toBe(true);
    // A check that does not cover every item is not a pass.
    expect(goalMet(standing({ type: "goal-check", goalId: "g1", results: [{ passed: true, note: "" }] }))).toBe(false);
  });

  it("ignores events of a goal it never saw", () => {
    expect(goalsOf([{ type: "goal-check", goalId: "zzz", results: [] }, { type: "goal-answer", goalId: "zzz" }])).toEqual([]);
    expect(standing().planId).toBe("p1");
  });
});
