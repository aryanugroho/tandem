import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Policy } from "@tandem/tools";
import { afterAll, describe, expect, it } from "vitest";
import type { PreparedRuntime } from "../src/acp.ts";
import { readAccount, readUsage, signOut, usageWindows } from "../src/account.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-own-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(path.join(root, "work"));
// Runs the command without a sandbox, so what Tandem itself decides can be seen.
writeFileSync(path.join(root, "open.sh"), '#!/bin/sh\nshift 2\nexec "$@"\n');
chmodSync(path.join(root, "open.sh"), 0o755);

const fake = fileURLToPath(new URL("./fake-own.ts", import.meta.url));
const command = (mode: string) => [process.execPath, fake, mode];
const runtime = (mode: string, over: Partial<PreparedRuntime> = {}): PreparedRuntime => ({
  name: "Fake",
  command: ["fake-acp"],
  status: command(mode),
  signOut: command(mode),
  usage: command(mode),
  install: "add it",
  modes: [],
  moveWith: { variable: "FAKE_HOME" },
  signIn: "fake login",
  securityTool: false,
  locked: [],
  profile: path.join(root, "profile"),
  ...over,
});
const policy: Policy = { folders: [{ path: path.join(root, "work"), access: "ro", trusted: false }], rules: [], allowedHosts: [], denied: [] };
const env = { PATH: process.env["PATH"], HOME: root };
const options = (mode: string, over: Partial<PreparedRuntime> = {}, signal = AbortSignal.timeout(10_000)) => ({ runtime: runtime(mode, over), policy, signal, env, sandbox: path.join(root, "open.sh") });

describe("who an agent is signed in as", () => {
  it("is told by its own status command: a clean exit, and the email it names if it names one", async () => {
    expect(await readAccount(options("json-in"))).toEqual({ signedIn: true, email: "me@example.com" });
    expect(await readAccount(options("text-in"))).toEqual({ signedIn: true, email: "me@example.com" });
    // It can say so on a clean exit, or by exiting with an error.
    expect(await readAccount(options("json-out"))).toEqual({ signedIn: false });
    expect(await readAccount(options("text-out"))).toEqual({ signedIn: false });
    expect(await readAccount(options("text-out-clean"))).toEqual({ signedIn: false });
    // What it complains of is kept, redacted, for the one who cannot tell why.
    expect(await readAccount(options("noisy"))).toEqual({ signedIn: true, error: "W1 admin_settings.go: could not read settings" });
    expect(await readAccount(options("fail"))).toEqual({ signedIn: false, error: "boom" });
  });

  it("says why when the command is missing, is not installed, hangs or cannot be started", async () => {
    expect((await readAccount(options("ok", { status: [] }))).error).toBe("Fake cannot do that");
    expect((await readAccount(options("ok", { status: ["no-such-program"] }))).error).toBe("Fake is not installed. To add it: add it");
    expect((await readAccount(options("hang", {}, AbortSignal.timeout(300)))).error).toBe("it did not answer in time");
    const missing = { ...options("ok"), sandbox: path.join(root, "no-such-sandbox") };
    expect((await readAccount(missing)).error).toBe("it could not be started");
  });

  it("runs in the agent's profile, by its variable or its flag, and without the sandbox where the agent asks for that", async () => {
    expect((await readAccount(options("json-in", { moveWith: { flag: "--home" } }))).email).toBe("me@example.com");
    // A command that takes no profile reads the user's own folder, which the sandbox closes.
    expect((await readAccount({ ...options("json-in", { bare: true }), sandbox: path.join(root, "no-such-sandbox") })).email).toBe("me@example.com");
    // Without a HOME in the environment, the user's own home is the one Tandem leaves alone.
    expect((await readAccount({ ...options("json-in"), env: { PATH: process.env["PATH"] } })).email).toBe("me@example.com");
  });
});

describe("signing an agent out", () => {
  it("runs the agent's own command, and says why it did not work", async () => {
    expect(await signOut(options("ok"))).toEqual({});
    expect(await signOut(options("fail"))).toEqual({ error: "boom" });
    expect(await signOut(options("silent"))).toEqual({ error: "it did not sign out" });
    expect(await signOut(options("ok", { signOut: [] }))).toEqual({ error: "Fake cannot do that" });
  });
});

describe("the plan windows of an agent's usage command", () => {
  it("are told by their window, kept at the worst of the groups, with only numbers and dates taken from the answer", () => {
    const bucket = (window: string, remaining: unknown, reset?: string) => ({ window, remaining_fraction: remaining, ...(reset ? { reset_time: reset } : {}) });
    expect(usageWindows(JSON.stringify({ command: { data: { groups: [{ buckets: [bucket("5h", 0.5, "2026-12-21T22:22:14Z")] }] } } }))).toEqual([
      { kind: "five_hour", used: 0.5, resetsAt: Date.parse("2026-12-21T22:22:14Z"), blocked: false },
    ]);
    const groups = [
      { buckets: [bucket("weekly", 0.75, "2026-12-28T17:22:14Z"), bucket("5h", 0.5, "not a date")] },
      // A group used more wins; one used less, an unknown window, a bad figure and a figure out of range do not break it.
      { buckets: [bucket("weekly", 0.25), bucket("5h", 0.75, "2026-12-21T22:22:14Z"), bucket("monthly", 0.1), bucket("5h", "x"), bucket("weekly", 0), bucket("weekly", 2), bucket("5h", -1)] },
      "junk",
      { buckets: "x" },
    ];
    expect(usageWindows(JSON.stringify({ command: { data: { groups } } }))).toEqual([
      { kind: "seven_day", used: 1, resetsAt: null, blocked: true },
      { kind: "five_hour", used: 1, resetsAt: null, blocked: true },
    ]);
    for (const nothing of ["not json", "{}", '{"command":{"data":{"groups":"x"}}}', "null"]) expect(usageWindows(nothing)).toEqual([]);
  });

  it("are read without a prompt, and the reason is said when there are none", async () => {
    expect((await readUsage(options("usage"))).windows.map((each) => [each.kind, each.used])).toEqual([["seven_day", 0.25], ["five_hour", 0.5]]);
    expect(await readUsage(options("fail"))).toEqual({ windows: [], error: "boom" });
    expect(await readUsage(options("text-in"))).toEqual({ windows: [], error: "it reported no plan window" });
  });
});
