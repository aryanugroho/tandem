import { describe, expect, it } from "vitest";
import { runChecks } from "../src/goal.ts";

describe("checking a goal", () => {
  it("runs commands and judges claims, in order, and says why one failed", async () => {
    const seen: string[] = [];
    const results = await runChecks(
      [{ kind: "command", argv: ["pnpm", "test"] }, { kind: "claim", text: "restore keeps dirty files" }, { kind: "claim", text: "docs updated" }, { kind: "command", argv: ["false"] }, { kind: "command", argv: ["nope"] }, { kind: "claim", text: "x" }],
      {
        run: async (argv) => (seen.push(argv.join(" ")), argv[0] === "false" ? Promise.reject(new Error("exit code 1\nsecret sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789")) : argv[0] === "nope" ? Promise.reject("not a program") : "ok"),
        judge: async (claim) => (claim.startsWith("restore") ? "PASS: it does" : claim === "x" ? "pass" : "FAIL: the docs are untouched"),
      },
    );
    expect(seen).toEqual(["pnpm test", "false", "nope"]);
    expect(results.map((result) => result.passed)).toEqual([true, true, false, false, false, true]);
    expect(results[0]!.note).toBe("exit code 0");
    expect(results[1]!.note).toBe("it does");
    expect(results[2]!.note).toBe("the docs are untouched");
    // What a failed command printed is redacted.
    expect(results[3]!.note).toContain("exit code 1");
    expect(results[3]!.note).not.toContain("sk-ant-api03");
    expect(results[4]!.note).toBe("not a program");
    // A bare verdict still says something.
    expect(results[5]!.note).toBe("judged met");
  });

  it("gives a note even when a check says nothing, and fails one that throws without a message", async () => {
    const results = await runChecks([{ kind: "claim", text: "a" }, { kind: "command", argv: ["x"] }], { run: async () => Promise.reject(new Error("")), judge: async () => "FAIL" });
    expect(results).toEqual([{ passed: false, note: "judged not met" }, { passed: false, note: "did not run" }]);
  });
});
