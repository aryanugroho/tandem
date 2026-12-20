import type { GoalCheck, GoalResult } from "@tandem/core";
import { redact } from "@tandem/tools";

export type GoalDeps = {
  /** Runs one command through the Tool Broker. Throws when it did not run or exited non-zero. */
  run(argv: string[]): Promise<string>;
  /** Asks a model without tools. Its answer starts with PASS or FAIL. */
  judge(claim: string): Promise<string>;
};

const noteOf = (text: string) => redact(text.replace(/\s+/g, " ").trim()).slice(0, 200);

/** Every check, in order. A check that cannot run has failed; nothing here throws. */
export async function runChecks(checks: GoalCheck[], deps: GoalDeps): Promise<GoalResult[]> {
  const results: GoalResult[] = [];
  for (const check of checks) {
    try {
      if (check.kind === "command") {
        await deps.run(check.argv);
        results.push({ passed: true, note: "exit code 0" });
      } else {
        const said = await deps.judge(check.text);
        const passed = /^\s*PASS\b/i.test(said);
        results.push({ passed, note: noteOf(said.replace(/^\s*(PASS|FAIL)\b:?/i, "")) || (passed ? "judged met" : "judged not met") });
      }
    } catch (error) {
      results.push({ passed: false, note: noteOf(error instanceof Error ? error.message : String(error)) || "did not run" });
    }
  }
  return results;
}
