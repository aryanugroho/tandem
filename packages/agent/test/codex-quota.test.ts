import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Policy } from "@tandem/tools";
import { afterAll, describe, expect, it } from "vitest";
import type { PreparedRuntime } from "../src/acp.ts";
import { codexWindows, readCodexAccount, readCodexQuota } from "../src/codex-quota.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-codexq-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(path.join(root, "work"));
// Runs the app server without a sandbox, so what Tandem itself decides can be seen.
writeFileSync(path.join(root, "open.sh"), '#!/bin/sh\nshift 2\nexec "$@"\n');
chmodSync(path.join(root, "open.sh"), 0o755);

const fake = fileURLToPath(new URL("./fake-codex.ts", import.meta.url));
const runtime = (mode: string, over: Partial<PreparedRuntime> = {}): PreparedRuntime => ({
  name: "Fake Codex",
  command: ["codex-acp"],
  appServer: [process.execPath, fake, mode],
  install: "add it",
  modes: ["read-only"],
  moveWith: { variable: "FAKE_HOME" },
  signIn: "fake login",
  securityTool: false,
  locked: [],
  profile: path.join(root, "profile"),
  ...over,
});
const policy: Policy = { folders: [{ path: path.join(root, "work"), access: "ro", trusted: false }], rules: [], allowedHosts: [], denied: [] };
const ask = (mode: string, over: Partial<PreparedRuntime> = {}, signal = AbortSignal.timeout(10_000)) =>
  readCodexQuota({ runtime: runtime(mode, over), policy, signal, env: { PATH: process.env["PATH"], HOME: root }, sandbox: path.join(root, "open.sh") });

describe("the plan windows Codex reports", () => {
  it("are told by their length, as a share used and when they reset, and nothing else is taken from the answer", () => {
    expect(codexWindows({ rateLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 2051222400 }, secondary: { usedPercent: 12.5, windowDurationMins: 10079, resetsAt: 2051800000, note: "ignore me" } } })).toEqual([
      { kind: "five_hour", used: 0.4, resetsAt: 2051222400000, blocked: false },
      { kind: "seven_day", used: 0.125, resetsAt: 2051800000000, blocked: false },
    ]);
    // Swapped places are told by length; unknown lengths keep their place; 100% is blocked; a figure that is not one is left out.
    expect(codexWindows({ rateLimits: { primary: { usedPercent: 5, windowDurationMins: 10080 }, secondary: { usedPercent: 6, windowDurationMins: 300 } } }).map((each) => each.kind)).toEqual(["seven_day", "five_hour"]);
    expect(codexWindows({ rateLimits: { primary: { usedPercent: 130, resetsAt: 0 }, secondary: { usedPercent: "x" } } })).toEqual([{ kind: "five_hour", used: 1, resetsAt: null, blocked: true }]);
    // The same kind twice keeps the first.
    expect(codexWindows({ rateLimits: { primary: { usedPercent: 1, windowDurationMins: 300 }, secondary: { usedPercent: 2, windowDurationMins: 300 } } })).toHaveLength(1);
    for (const nothing of [null, undefined, "x", {}, { rateLimits: [] }]) expect(codexWindows(nothing)).toEqual([]);
  });
});

describe("asking Codex for its plan windows", () => {
  it("reads them from its app server, in its own profile, without a prompt", async () => {
    const read = await ask("limits");
    expect(read.error).toBeUndefined();
    expect(read.windows.map((each) => each.kind)).toEqual(["five_hour", "seven_day"]);
  });

  it("says why when there is none, or the agent refuses, stops or cannot be started", async () => {
    expect((await ask("none")).error).toContain("no plan window");
    expect((await ask("odd")).windows).toHaveLength(1);
    expect((await ask("error")).error).toBe("not signed in");
    expect((await ask("exit")).error).toBe("it stopped before it answered");
    expect((await ask("limits", { appServer: [] })).error).toContain("is not installed");
    expect((await ask("limits", { appServer: undefined } as never)).error).toContain("is not installed");
    expect((await ask("stderr")).error).toBe("boom");
    expect((await ask("bare")).error).toBe("it refused");
    // Without a HOME in the environment, the user's own home is the one Tandem leaves alone.
    expect((await readCodexQuota({ runtime: runtime("limits"), policy, signal: AbortSignal.timeout(10_000), env: { PATH: process.env["PATH"] }, sandbox: path.join(root, "open.sh") })).windows).toHaveLength(2);
    expect((await ask("limits", { appServer: ["no-such-program"] })).error).toContain("is not installed");
    expect((await ask("hang", {}, AbortSignal.timeout(300))).error).toBe("it did not answer in time");
    expect((await ask("limits", { moveWith: { flag: "--home" } })).windows).toHaveLength(2);
    const missing = await readCodexQuota({ runtime: runtime("limits"), policy, signal: AbortSignal.timeout(5000), env: { PATH: process.env["PATH"], HOME: root }, sandbox: path.join(root, "no-such-sandbox") });
    expect(missing.error).toBe("it could not be started");
  });
});

describe("asking Codex who is signed in", () => {
  it("takes only the kind and the email of the account from its app server", async () => {
    const who = (mode: string) => readCodexAccount({ runtime: runtime(mode), policy, signal: AbortSignal.timeout(10_000), env: { PATH: process.env["PATH"], HOME: root }, sandbox: path.join(root, "open.sh") });
    expect(await who("limits")).toEqual({ signedIn: true, email: "me@example.com" });
    expect(await who("key")).toEqual({ signedIn: true });
    expect(await who("none")).toEqual({ signedIn: false });
    expect(await who("error")).toEqual({ signedIn: false, error: "not signed in" });
  });
});
