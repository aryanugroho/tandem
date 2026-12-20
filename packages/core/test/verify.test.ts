import { describe, expect, it } from "vitest";
import { maxFindings, modelFamily, parseFindings } from "../src/verify.ts";

describe("model families", () => {
  it("names the company behind an agent or a model, and nothing when the name does not say", () => {
    expect(modelFamily("Claude Code")).toBe("anthropic");
    expect(modelFamily("anthropic:claude-opus-5-5")).toBe("anthropic");
    expect(modelFamily("Codex")).toBe("openai");
    expect(modelFamily("openai:gpt-5")).toBe("openai");
    expect(modelFamily("Gemini")).toBe("google");
    expect(modelFamily("google:gemini-3")).toBe("google");
    expect(modelFamily("My own agent")).toBeNull();
  });
});

describe("what a verifier said", () => {
  it("reads finding lines, and cuts and cleans each part", () => {
    const said = ["Looked at the diff.", "FINDING: Untracked files are overwritten | restore.ts:42 | copyFile replaces it\u202e without checking.", "finding: Second | | just a title", "FINDING: |x|y"].join("\n");
    expect(parseFindings(said)).toEqual([
      { title: "Untracked files are overwritten", where: "restore.ts:42", detail: "copyFile replaces it  without checking." },
      { title: "Second", where: "", detail: "just a title" },
    ]);
    expect(parseFindings("FINDING: Only a title")).toEqual([{ title: "Only a title", where: "", detail: "" }]);
    expect(parseFindings(`FINDING: ${"a".repeat(500)} | ${"b".repeat(500)} | ${"c".repeat(900)}`)![0]).toEqual({ title: "a".repeat(120), where: "b".repeat(120), detail: "c".repeat(400) });
    expect(parseFindings(Array.from({ length: 20 }, (_, i) => `FINDING: t${i} | w | d`).join("\n"))).toHaveLength(maxFindings);
  });

  it("takes only an explicit clean answer as clean", () => {
    expect(parseFindings("NO FINDINGS")).toEqual([]);
    expect(parseFindings("All good\nno findings.")).toEqual([]);
    expect(parseFindings("It looks fine to me.")).toBeNull();
    expect(parseFindings("")).toBeNull();
  });
});
