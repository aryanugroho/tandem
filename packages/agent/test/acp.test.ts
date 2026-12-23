import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { request } from "node:http";
import type { AgentEvent, Tool } from "@tandem/core";
import type { Policy } from "@tandem/tools";
import { afterAll, describe, expect, it } from "vitest";
import { serveTools } from "../src/mcp-proxy.ts";
import { type AcpOptions, type AcpRequest, findProgram, installPackage, modelChoices, type PreparedRuntime, runAcp, runtimes, signInCommand } from "../src/acp.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-acp-")));
const at = (...parts: string[]) => path.join(root, ...parts);
for (const folder of ["project/keys", "home/.claude", "data", "outside"]) mkdirSync(at(folder), { recursive: true });
writeFileSync(at("project", "keys", "api.pem"), "secret");
// Runs the agent without a sandbox, so what Tandem itself decides can be seen.
writeFileSync(at("open.sh"), '#!/bin/sh\nshift 2\nexec "$@"\n');
chmodSync(at("open.sh"), 0o755);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const fake = fileURLToPath(new URL("./fake-acp.ts", import.meta.url));
const runtime = (modes = "default,yolo yolo", over: Partial<PreparedRuntime> = {}): PreparedRuntime => ({
  name: "Fake",
  command: [process.execPath, fake, modes],
  install: "add it",
  modes: ["default"],
  moveWith: { variable: "FAKE_HOME" },
  signIn: "fake login",
  securityTool: false,
  locked: ["nested/config.toml", "hooks"],
  profile: at("agents", "fake"),
  ...over,
});
const policy: Policy = {
  folders: [{ path: at("project"), access: "rw", trusted: true }],
  rules: [],
  allowedHosts: [],
  denied: [at("data")],
};

async function run(steps: unknown, options: Partial<AcpOptions> = {}, answer: "once" | "turn" | "deny" = "once") {
  const asked: AcpRequest[] = [];
  const events: AgentEvent[] = [];
  const generator = runAcp({
    runtime: runtime(),
    policy,
    cwd: at("project"),
    prompt: `Do it.\n@@${JSON.stringify(steps)}`,
    edits: true,
    signal: new AbortController().signal,
    approve: async (request) => (asked.push(request), answer),
    env: { PATH: process.env["PATH"], HOME: at("home"), ANTHROPIC_API_KEY: "sk-secret" },
    sandbox: at("open.sh"),
    ...options,
  });
  for await (const event of generator) events.push(event);
  const said = events.flatMap((event) => (event.type === "text" ? [event.text] : [])).join("");
  return { events, asked, said, last: events.at(-1)! };
}

describe("runAcp", () => {
  it("reports what the agent says and does", async () => {
    const call = (status: string, title?: string) => ({ sessionUpdate: title ? "tool_call" : "tool_call_update", toolCallId: "1", status, ...(title ? { title } : {}) });
    const { events, last } = await run([
      { say: "Reading. " },
      { update: call("pending", "Read a‮b") },
      { update: call("in_progress") },
      { update: call("completed") },
      { update: { sessionUpdate: "tool_call", toolCallId: "2", title: "Run", status: "failed" } },
      { update: { sessionUpdate: "tool_call_update", toolCallId: "3" } },
      { update: { sessionUpdate: "plan", entries: [] } },
      { update: { sessionUpdate: "agent_message_chunk", content: { type: "image", data: "", mimeType: "image/png" } } },
      { say: "Done." },
    ]);
    expect(events.filter((event) => event.type.startsWith("tool"))).toMatchObject([
      { type: "tool-start", call: { id: "1", name: "Read a\\u{202e}b" } },
      { type: "tool-end", callId: "1", isError: false },
      { type: "tool-start", call: { id: "2", name: "Run" } },
      { type: "tool-end", callId: "2", isError: true },
      { type: "tool-start", call: { id: "3", name: "tool" } },
    ]);
    expect(last).toEqual({ type: "done", text: "Reading. Done." });
  });

  it("says which file a step read or wrote, however late it is told", async () => {
    const call = (toolCallId: string, more: object) => ({ update: { sessionUpdate: "tool_call", toolCallId, title: "x", ...more } });
    const { events } = await run([
      call("1", { kind: "read", status: "pending" }),
      call("1", { status: "completed", locations: [{ path: "/w/a.ts" }] }),
      call("2", { kind: "edit", status: "completed", content: [{ type: "diff", path: "/w/b.md", newText: "x" }, { type: "diff", path: "/w/d‮.md", newText: "y" }] }),
      call("3", { kind: "execute", status: "completed", locations: [{ path: "/w/c.ts" }] }),
      call("4", { kind: "read", status: "completed" }),
    ]);
    const written = [{ path: "/w/b.md", access: "write" }, { path: "/w/d\\u{202e}.md", access: "write" }];
    expect(events.flatMap((event) => (event.type === "tool-end" ? [event.files] : []))).toEqual([[{ path: "/w/a.ts", access: "read" }], written, undefined, undefined]);
  });

  it("keeps what a call was given and what came back, short and without secrets", async () => {
    const call = (toolCallId: string, more: object) => ({ update: { sessionUpdate: "tool_call", toolCallId, title: "x", ...more } });
    const { events } = await run(
      [
        call("1", { kind: "execute", title: "ls", status: "pending" }),
        call("1", { rawInput: { command: "ls hunter2-value", long: "a".repeat(900), deep: [[[["far"]]]], n: 2, none: null } }),
        call("1", { status: "completed", rawOutput: { formatted_output: "a.ts hunter2-value\u202e", exit_code: 0 } }),
        // The text of a file is not kept, but why it could not be read is.
        call("2", { kind: "read", status: "completed", rawInput: { file: "a.ts" }, rawOutput: "what is in it" }),
        call("3", { kind: "read", status: "failed", rawOutput: "no such file" }),
        call("4", { kind: "other", status: "completed", rawInput: { q: "a" }, content: [{ type: "content", content: { type: "text", text: "one" } }, { type: "content", content: { type: "image", data: "", mimeType: "image/png" } }, { type: "content", content: { type: "text", text: "two" } }] }),
        call("5", { status: "completed", rawOutput: [{ rows: 1 }, 7, "b".repeat(9000)] }),
        call("6", { status: "completed" }),
        call("7", { status: "pending" }),
        call("7", { status: "completed", rawInput: { late: true } }),
      ],
      { runtime: runtime(undefined, { secrets: ["hunter2-value"] }) },
    );
    const ends = events.flatMap(({ ...event }) => (event.type === "tool-end" ? [event] : []));
    expect(events.find((event) => event.type === "tool-start")).toEqual({ type: "tool-start", call: { id: "1", name: "ls", input: {} }, kind: "execute" });
    expect(ends[0]).toMatchObject({ output: "a.ts [redacted]\\u{202e}", input: { command: "ls [redacted]", long: "a".repeat(500), deep: [[["…"]]], n: 2, none: null }, kind: "execute" });
    expect(ends[1]).not.toHaveProperty("output");
    expect(ends[1]).not.toHaveProperty("input");
    expect(ends[2]).toMatchObject({ output: "no such file", isError: true });
    expect(ends[3]).toMatchObject({ output: "one\ntwo" });
    expect(events.find((event) => event.type === "tool-start" && event.call.id === "4")).toMatchObject({ call: { input: { q: "a" } }, kind: "other" });
    expect(ends[4]!.output).toHaveLength(4000);
    expect(ends[4]!.output).toMatch(/^\{"rows":1\}\nb+$/);
    expect(ends[5]).not.toHaveProperty("output");
    expect(ends[6]).toMatchObject({ input: { late: true } });
    expect(ends[6]).not.toHaveProperty("kind");
  });

  it("names a call to one of Tandem's tools as Tandem does, however the agent names it", async () => {
    const named = (toolCallId: string, more: object) => ({ update: { sessionUpdate: "tool_call", toolCallId, status: "completed", rawInput: { q: 1 }, rawOutput: "found", ...more } });
    const tools = ["mcp__linear__search_issues", "run_command", "read_file"].map((name): Tool => ({ name, description: "", parameters: {}, run: async () => "" }));
    const { events } = await run(
      [
        named("1", { title: "tandem: linear__search_issues" }),
        named("2", { title: "Search", _meta: { claudeCode: { toolName: "mcp__tandem__linear__search_issues" } } }),
        named("3", { title: "linear__search_issues (tandem MCP Server)" }),
        named("4", { title: "Tool: tandem/run_command", name: "nothing" }),
        named("5", { title: "tandem.read_file" }),
        named("6", { title: "tandem: unknown_tool" }),
      ],
      { tools },
    );
    const starts = events.flatMap((event) => (event.type === "tool-start" ? [event.call.name] : []));
    const outputs = events.flatMap((event) => (event.type === "tool-end" ? [event.output] : []));
    expect(starts).toEqual(["mcp__linear__search_issues", "mcp__linear__search_issues", "mcp__linear__search_issues", "run_command", "read_file", "tandem: unknown_tool"]);
    // What a file holds is not kept, whoever read it.
    expect(outputs).toEqual(["found", "found", "found", "found", undefined, "found"]);
  });

  const limit = (info: unknown) => ({ update: { sessionUpdate: "usage_update", used: 1, size: 2, _meta: { "_claude/rateLimit": info } } });

  it("passes on the plan window an agent reports, and waits between steps when told", async () => {
    const info = { status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.96, resetsAt: 2051222400 };
    const call = (status: string) => ({ update: { sessionUpdate: "tool_call", toolCallId: "1", title: "Read", status } });
    const held = () => "held back: full";
    const steps = [limit(info), limit(undefined), { update: { sessionUpdate: "usage_update", used: 1, size: 2 } }, call("completed"), { say: "after" }];
    const { events, said, last } = await run(steps, { held });
    // The same numbers three times are one reading; what the context holds comes with or without a plan window.
    expect(events.filter((event) => event.type === "context-use")).toEqual([{ type: "context-use", agent: expect.any(String), used: 1, size: 2 }]);
    expect(events.filter((event) => event.type === "quota")).toEqual([
      { type: "quota", agent: "Fake", windows: [{ kind: "five_hour", used: 0.96, resetsAt: 2051222400_000, blocked: false }] },
    ]);
    expect(last).toEqual({ type: "failed", reason: "held back: full", quota: "Fake" });
    expect(said).toBe("");
  });

  it("says when a turn was refused for the plan's limit", async () => {
    const { events, last } = await run([{ fail: { errorKind: "rate_limit", rateLimit: { status: "rejected", rateLimitType: "five_hour", resetsAt: 2051222400 } } }]);
    expect(events[0]).toMatchObject({ type: "quota", windows: [{ blocked: true }] });
    expect(last).toMatchObject({ type: "failed", quota: "Fake" });
  });

  it("asks the user, answers once and remembers for the run only what was said", async () => {
    const ask = { toolCallId: "1", title: "Run tests", kind: "execute", rawInput: { command: "npm test​" } };
    const once = await run([{ ask }, { ask }]);
    expect(once.asked).toHaveLength(2);
    expect(once.said).toBe("allow_once allow_once ");
    // The command goes as it is: what a card will not show in one plain line is for its reader to refuse.
    expect(once.asked[0]).toEqual({ title: "Run tests", path: at("project"), preview: 'Run tests\n{\n  "command": "npm test\\u{200b}"\n}', command: "npm test\u200b" });

    const turn = await run([{ ask }, { ask }], {}, "turn");
    expect(turn.asked).toHaveLength(1);
    expect((await run([{ ask }], {}, "deny")).said).toBe("reject_once ");
    // Without a one-time choice there is nothing safe to select.
    expect((await run([{ ask, offer: ["allow_always"] }])).said).toBe("cancelled ");
  });

  it("answers for the user as the mode says, while it runs", async () => {
    const ask = (more: object) => ({ ask: { toolCallId: "1", title: "t", kind: "execute", rawInput: { command: "npm test" }, ...more } });
    const mine = ask({ kind: "other", title: "mcp__tandem__linear__comment" });
    const inMode = (mode: "manual" | "auto" | "bypass", steps: object[], more = {}) => run(steps as never, { policy: { folders: [{ path: at("project"), access: "rw", trusted: true }], rules: [], allowedHosts: [], mode: () => mode }, ...more });
    const auto = await inMode("auto", [ask({}), ask({ rawInput: { command: "git push" } }), mine, ask({ kind: "other" })]);
    expect(auto.asked).toHaveLength(2);
    const bypass = await inMode("bypass", [ask({ rawInput: { command: "git push" } }), ask({ kind: "fetch" }), ask({ kind: "edit", locations: [{ path: ".env" }] })]);
    expect(bypass.asked).toEqual([]);
    expect(bypass.said).toBe("allow_once allow_once reject_once ");
    // What is blocked in every mode is refused without a card.
    const blocked = await run([ask({})], { policy: { ...policy, asks: { outsideWrites: "ask", commands: "never", network: "ask" } } });
    expect([blocked.asked, blocked.said]).toEqual([[], "reject_once "]);
    // The one that coordinates has no tools but Tandem's, and those ask themselves.
    const manual = await inMode("manual", [ask({ kind: undefined }), ask({})], { brokered: true });
    expect([manual.asked, manual.said]).toEqual([[], "allow_once reject_once "]);
  });

  it("names a command only when the request is nothing but that command", async () => {
    const ask = (rawInput: unknown, kind = "execute") => ({ ask: { toolCallId: "1", title: "t", kind, rawInput } });
    const command = "npm test";
    const { asked } = await run([
      // As claude-agent-acp and codex-acp send it.
      ask({ command, description: "Run the tests", timeout: 1000, run_in_background: false }),
      ask({ command, cwd: at("project") }),
      // Each of these changes what running it means, or is not a command.
      ask({ command, cwd: at("home") }),
      ask({ command, dangerouslyDisableSandbox: true }),
      ask({ command, additionalPermissions: { network: true } }),
      ask({ command, url: "https://example.com" }),
      ask({ command: ["npm", "test"] }),
      ask({ command }, "other"),
      ask(undefined),
    ]);
    expect(asked.map((each) => each.command)).toEqual([command, command, ...Array(7).fill(undefined)]);
    // A stored key in it: the card cannot show it whole.
    const keyed = await run([ask({ command: "echo hunter2-value" })], { runtime: runtime("default,yolo yolo", { secrets: ["hunter2-value"] }) });
    expect(keyed.asked).toEqual([expect.not.objectContaining({ command: expect.anything() })]);
  });

  it("shows a diff when there is no input, and names what little it is told", async () => {
    const diff = { type: "diff", path: "a.ts", oldText: "1", newText: "two" };
    const other = { type: "content", content: { type: "text", text: "x" } };
    const { asked } = await run([
      { ask: { toolCallId: "1", kind: "edit", locations: [{ path: "a.ts" }], content: [other, diff] } },
      { ask: { toolCallId: "2" } },
    ]);
    expect(asked).toEqual([
      { title: "an action", path: at("project", "a.ts"), preview: "edit\n--- a.ts\ntwo" },
      { title: "an action", path: at("project"), preview: "an action" },
    ]);
  });

  it("refuses without asking: never-read files, Tandem's data, what is too long, changes by research", async () => {
    const ask = (over: object) => ({ ask: { toolCallId: "1", title: "t", ...over } });
    const steps = [
      ask({ locations: [{ path: "keys/api.pem" }] }),
      ask({ locations: [{ path: at("data", "daemon.json") }] }),
      ask({ rawInput: "x".repeat(30_000) }),
      ask({ kind: "delete" }),
    ];
    const research = await run(steps, { edits: false });
    expect(research.asked).toEqual([]);
    expect(research.said).toBe("reject_once ".repeat(4));
    expect((await run([ask({ kind: "delete" })])).asked).toHaveLength(1);
  });

  it("uses only a mode that asks", async () => {
    expect((await run([], { runtime: runtime("default,yolo default") })).last.type).toBe("done");
    expect((await run([], { runtime: runtime("none x") })).last).toEqual({
      type: "failed",
      reason: "Fake: it has no mode that asks before acting (it offers none)",
    });
    expect((await run([], { runtime: runtime("yolo yolo") })).last).toEqual({
      type: "failed",
      reason: "Fake: it has no mode that asks before acting (it offers yolo)",
    });
    const switched = await run([{ update: { sessionUpdate: "current_mode_update", currentModeId: "default" } }, { update: { sessionUpdate: "current_mode_update", currentModeId: "yolo" } }, { hang: true }]);
    expect(switched.last).toMatchObject({ type: "failed", reason: 'Fake: it switched to "yolo", which acts without asking' });
  });

  it("gives the agent no API keys, its own settings and the installed CLI", async () => {
    const own = runtime(undefined, { env: { AGENT_MODE: "read-only" }, cli: { variable: "CLI_PATH", command: process.execPath }, meta: { a: 1 } });
    const { said } = await run([{ env: "ANTHROPIC_API_KEY" }, { env: "AGENT_MODE" }, { env: "CLI_PATH" }], { runtime: own });
    expect(said).toContain("ANTHROPIC_API_KEY= meta=");
    expect(said).toContain('AGENT_MODE=read-only meta={"a":1}');
    expect(said).toContain(`CLI_PATH=${process.execPath}`);
    expect((await run([{ env: "HOME" }], { runtime: own, env: { PATH: process.env["PATH"] } })).last.type).toBe("done");
    const without = runtime(undefined, { cli: { variable: "CLI_PATH", command: "no-such-cli" } });
    expect((await run([{ env: "CLI_PATH" }], { runtime: without })).said).toContain("CLI_PATH= ");
  });

  it("says why it stopped: not installed, a refusal, a crash, a cancel", async () => {
    expect((await run([], { runtime: runtime(undefined, { command: ["no-such-agent"] }) })).last).toEqual({
      type: "failed",
      reason: "Fake is not installed. To add it: add it",
    });
    expect((await run([{ stop: "refusal" }])).last).toEqual({ type: "failed", reason: "Fake stopped: refusal" });
    expect((await run([{ stop: "cancelled" }])).last).toEqual({ type: "cancelled" });
    const crashed = (await run([{ crash: "boom sk-abcdefghijklmnopqrstuvwxyz" }])).last as Extract<AgentEvent, { type: "failed" }>;
    expect(crashed.type).toBe("failed");
    expect(crashed.reason).toContain("boom");
    expect(crashed.reason).not.toContain("abcdefghij");
    expect((await run([], { sandbox: at("no-such-sandbox") })).last.type).toBe("failed");

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);
    expect((await run([{ hang: true }], { signal: controller.signal })).last).toEqual({ type: "cancelled" });
    expect((await run([], { signal: AbortSignal.abort() })).last).toEqual({ type: "cancelled" });
  });

  it("cannot rewrite what configures it, in this thread or for later ones", async () => {
    const own = at("agents", "fake");
    const { said } = await run(
      [
        { write: { path: path.join(own, "nested", "config.toml"), text: "x" } },
        { write: { path: path.join(own, "hooks"), text: "x" } },
        { move: { from: path.join(own, "nested"), to: path.join(own, "aside") } },
        { move: { from: own, to: at("agents", "gone") } },
        { write: { path: path.join(own, "nested", "session"), text: "x" } },
      ],
      { sandbox: "/usr/bin/sandbox-exec" },
    );
    expect(said).toBe("refused EPERM refused EPERM refused EPERM refused EPERM written ");
  });

  it("hands Claude the token Tandem keeps through its own CLI, never its environment or Keychain, and shows it nowhere", async () => {
    expect(runtimes.claude).toMatchObject({ securityTool: false, tokenVariable: "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR", env: { CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1" } });
    const signed = runtime(undefined, { tokenVariable: "FAKE_TOKEN_FD", token: "tok-0123456789", cli: { variable: "FAKE_CLI", command: "/bin/cat" } });
    const { said } = await run([{ signIn: "FAKE_CLI" }], { runtime: signed, sandbox: "/usr/bin/sandbox-exec" });
    const [, got, environment] = /got=(\S*) env=(\S*)/.exec(said)!;
    expect(Buffer.from(got!, "base64").toString()).toBe("tok-0123456789");
    const seen = JSON.parse(Buffer.from(environment!, "base64").toString()) as NodeJS.ProcessEnv;
    expect(seen["FAKE_TOKEN_FD"]).toBe("3");
    expect(JSON.stringify(seen)).not.toContain("0123456789");
    const refused = await run([{ crash: "Authentication required tok-0123456789" }], { runtime: signed });
    const { reason } = refused.last as Extract<AgentEvent, { type: "failed" }>;
    expect(reason).toContain("Sign in again under Settings > Providers.");
    expect(reason).not.toContain("0123456789");
    // With no token, or no CLI of its own to hand it to, it is not started at all.
    expect((await run([], { runtime: runtime(undefined, { tokenVariable: "FAKE_TOKEN_FD" }) })).events).toEqual([{ type: "failed", reason: "Fake is not signed in. Sign in under Settings > Providers." }]);
    for (const [cli, needs] of [[{ variable: "FAKE_CLI", command: "no-such-program" }, "no-such-program"], [undefined, "its own CLI"]] as const) {
      const { events } = await run([], { runtime: runtime(undefined, { tokenVariable: "FAKE_TOKEN_FD", token: "tok-0123456789", ...(cli ? { cli } : {}) }) });
      expect(events).toEqual([{ type: "failed", reason: `Fake needs ${needs}, which is not installed.` }]);
    }
  });

  it("tells an agent where its profile is, by variable or flag", async () => {
    expect((await run([{ env: "FAKE_HOME" }])).said).toContain(`FAKE_HOME=${at("agents", "fake")} `);
    const flagged = runtime(undefined, { moveWith: { flag: "--dir" } });
    expect((await run([{ env: "FAKE_HOME" }], { runtime: flagged })).said).toContain("FAKE_HOME= ");
    expect(signInCommand(runtime(), "/a b/it's")).toBe(`FAKE_HOME='/a b/it'\\''s' fake login`);
    expect(signInCommand(flagged, "/p")).toBe("fake login --dir '/p'");
    // The agent's own settings come first, quoted.
    expect(signInCommand({ ...runtime(), env: { KEEP: "a'b" } }, "/p")).toBe(`KEEP='a'\\''b' FAKE_HOME='/p' fake login`);
    expect(signInCommand({ ...flagged, env: { KEEP: "x" } }, "/p")).toBe("KEEP='x' fake login --dir '/p'");
    const { last } = await run([{ crash: "Authentication required" }]);
    expect((last as Extract<AgentEvent, { type: "failed" }>).reason).toContain(`in Terminal: FAKE_HOME='${at("agents", "fake")}' fake login`);

    symlinkSync(at("outside"), at("agents", "linked"));
    expect((await run([], { runtime: runtime(undefined, { profile: at("agents", "linked") }) })).last).toEqual({
      type: "failed",
      reason: `Fake: ${at("agents", "linked")} is not a folder`,
    });
  });

  it("leaves nothing running, and does not wait on what keeps its pipes", async () => {
    const alive = (pid: number) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    const finished = await run([{ orphan: "ignore" }]);
    const left = Number(finished.said);
    await expect.poll(() => alive(left)).toBe(false);

    // Its parent is gone before Tandem can look, so only the pipes matter here.
    const crashed = await run([{ orphan: "inherit" }, { crash: "gone" }]);
    expect(crashed.last.type).toBe("failed");
    process.kill(Number(crashed.said), "SIGKILL");
  });

  it("is held to the project by the real sandbox, whatever it asks or not", async () => {
    const write = (file: string) => ({ write: { path: file, text: "x" } });
    const { said } = await run(
      [write(at("project", "in.txt")), write(at("outside", "out.txt")), write(at("agents", "fake", "session")), write(at("home", ".claude", "settings.json")), write(at("project", "keys", "api.pem"))],
      { sandbox: "/usr/bin/sandbox-exec" },
    );
    expect(said).toBe("written refused EPERM written refused EPERM refused EPERM ");
    expect(existsSync(at("outside", "out.txt"))).toBe(false);
  });
});

describe("an added agent", () => {
  const added = () => runtime("default,yolo yolo", { moveWith: { variable: "HOME" }, fresh: true, locked: [], env: { ACME_KEY: "hunter2-value" }, secrets: ["hunter2-value"], profile: at("agents", "added") });

  it("starts with an empty home and never shows the values it was given", async () => {
    const { said, asked, events } = await run(
      [{ env: "HOME" }, { env: "ACME_KEY" }, { update: { sessionUpdate: "tool_call", toolCallId: "1", title: "echo hunter2-value", status: "completed" } }, { ask: { toolCallId: "2", title: "send hunter2-value", rawInput: { key: "hunter2-value" } } }],
      { runtime: added() },
    );
    expect(said).not.toContain("hunter2");
    expect(said).toContain("ACME_KEY=[redacted]");
    expect(said).not.toContain(at("home"));
    expect(JSON.stringify([asked, events])).not.toContain("hunter2");
    expect(existsSync(at("agents", "added"))).toBe(false);
  });

  it("hides a value that arrives in two pieces, and keeps the words around it", async () => {
    const { said, last } = await run([{ say: "key: hunter2-" }, { say: "value, done" }, { say: "." }], { runtime: added() });
    expect(said).toBe("key: [redacted], done.");
    expect(last).toEqual({ type: "done", text: said });
  });

  it("is not started where something else holds its folder's name", async () => {
    writeFileSync(at("taken"), "x");
    const { last } = await run([], { runtime: runtime("default default", { profile: at("taken") }) });
    expect(last).toMatchObject({ type: "failed", reason: expect.stringContaining("is not a folder") });
  });

  it("is refused everything when nobody can be asked", async () => {
    const { said } = await run([{ ask: { toolCallId: "1", title: "rm" } }], { runtime: added(), approve: undefined as never });
    expect(said).toContain("reject_once");
  });

  it("reads the model setting from what the agent lists, and says nothing when there is none", () => {
    expect(modelChoices(null)).toEqual({ configId: "", models: [], current: null });
    expect(modelChoices(undefined).models).toEqual([]);
    expect(modelChoices([{ id: "effort", category: "thought_level", type: "select" }]).models).toEqual([]);
    expect(modelChoices([{ id: "m", category: "model", type: "select" }])).toEqual({ configId: "m", models: [], current: null });
    expect(modelChoices([{ id: "m", category: "model", type: "select", options: [{ value: "a", name: "A" }, { options: [{ value: "b", name: "B" }] }], currentValue: "b" } as never])).toEqual({ configId: "m", models: [{ id: "a", name: "A" }, { id: "b", name: "B" }], current: "b" });
  });

  it("says which models the agent offers, and runs on the one the user chose if it is offered", async () => {
    const offered = (models: unknown) => ((models as { id: string }[]).map((model) => model.id));
    let listed: unknown;
    const probed = await run([], { runtime: runtime("default models", { command: [process.execPath, fake, "default,yolo yolo", "models"] }), probe: true, onModels: (models) => (listed = models) });
    expect(offered(listed)).toEqual(["sonnet", "opus"]);
    expect(probed.events).toEqual([{ type: "done", text: "default" }]);
    const chosen = await run([{ model: true }], { runtime: runtime("", { command: [process.execPath, fake, "default,yolo yolo", "models"], model: "opus" }) });
    expect(chosen.said).toBe("model=opus ");
    // Already the one in use: nothing is changed. One it no longer offers is ignored: the agent runs on its own.
    const same = await run([{ model: true }], { runtime: runtime("", { command: [process.execPath, fake, "default,yolo yolo", "models"], model: "sonnet" }) });
    expect(same.said).toBe("model=sonnet ");
    const unknown = await run([{ model: true }], { runtime: runtime("", { command: [process.execPath, fake, "default,yolo yolo", "models"], model: "gpt-9" }) });
    expect(unknown.said).toBe("model=sonnet ");
    // An agent that offers no model setting has nothing to choose from, and still runs.
    const none = await run([{ model: true }], { runtime: runtime("default,yolo yolo", { model: "opus" }) });
    expect(none.said).toBe("model=sonnet ");
  });

  it("can be checked without a prompt", async () => {
    const { events } = await run([{ say: "never" }], { runtime: added(), probe: true });
    expect(events).toEqual([{ type: "done", text: "default" }]);
  });
});

describe("runtimes", () => {
  it("start in a mode that asks, and are found where the CLIs are installed", () => {
    for (const each of Object.values(runtimes)) expect(each.modes).not.toContain("yolo");
    expect(findProgram("sh", {})).toBe("/bin/sh");
    expect(findProgram("tandem-nothing")).toBeNull();
    mkdirSync(at("home", ".local", "bin"), { recursive: true });
    writeFileSync(at("home", ".local", "bin", "mine"), "");
    chmodSync(at("home", ".local", "bin", "mine"), 0o755);
    expect(findProgram("mine", { HOME: at("home") })).toBe(at("home", ".local", "bin", "mine"));
  });

  it("offers an install button only where the install line is an npm package", () => {
    expect(Object.entries(runtimes).map(([id, each]) => [id, installPackage(each)])).toEqual([
      ["claude", "@agentclientprotocol/claude-agent-acp"],
      ["codex", "@agentclientprotocol/codex-acp"],
      ["agy", null],
    ]);
    expect(installPackage({ ...runtimes.claude, install: "npm install -g x; rm -rf ~" })).toBeNull();
    expect(installPackage({ ...runtimes.claude, install: "npm install -g plain-name" })).toBe("plain-name");
  });
});

describe("the MCP tools of a task", () => {
  const tool = (name: string, run: Tool["run"]): Tool => ({ name, description: name, parameters: { type: "object" }, run });
  const tools = [
    tool("mcp__linear__echo", async (input) => `echoed ${JSON.stringify(input)}`),
    tool("mcp__linear__fail", async () => {
      throw new Error("not allowed");
    }),
  ];

  it("reach the agent through Tandem, behind a token it never shows, until the thread ends", async () => {
    const steps = [{ mcp: {} }, { mcp: { tool: "linear__echo", args: { a: 1 } } }, { mcp: { tool: "linear__fail" } }, { mcp: { tool: "nope" } }, { mcp: { token: "Bearer wrong" } }];
    const { said } = await run(steps, { tools });
    expect(said).toContain("linear__echo,linear__fail ");
    expect(said).toContain('echoed {"a":1} ');
    expect(said).toContain("error not allowed ");
    expect(said).toContain("error no such tool ");
    expect(said).toContain("401 ");
    expect(said).toContain("given Bearer [redacted] ");
  });

  it("are left out for an agent that cannot take them", async () => {
    let told = 0;
    const agent = runtime("default,yolo yolo", { command: [process.execPath, fake, "default,yolo yolo", "no-mcp"] });
    const { said } = await run([{ mcp: {} }], { tools, runtime: agent, unreachable: () => told++ });
    expect([said, told]).toEqual(["no servers ", 1]);
    expect((await run([{ mcp: {} }], { runtime: agent, unreachable: () => told++ })).said).toBe("no servers ");
    expect(told).toBe(1);
  });

  it("keep names apart and short enough for the agent's prefix", async () => {
    const long = `mcp__server__${"a".repeat(60)}`;
    const { said } = await run([{ mcp: {} }], { tools: [tool(`${long}1`, async () => ""), tool(`${long}2`, async () => "")] });
    const names = said.split(" ")[0]!.split(",");
    expect(names.map((name) => name.length)).toEqual([51, 49]);
    expect(new Set(names).size).toBe(2);
  });

  it("stop a call the agent cancels while its request is still open, and every call when the thread ends", async () => {
    const seen: AbortSignal[] = [];
    const slow = tool("mcp__s__wait", (_input, signal) => new Promise<string>((resolve) => (seen.push(signal), signal.addEventListener("abort", () => resolve("stopped")))));
    const proxy = await serveTools([slow], new AbortController().signal);
    const headers = { authorization: `Bearer ${proxy.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" };
    const send = (message: object) => fetch(proxy.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...message }) }).then((response) => response.text()).catch(() => "gone");
    const started = async (count: number) => {
      while (seen.length < count) await new Promise((resolve) => setTimeout(resolve, 10));
    };

    const first = send({ id: 7, method: "tools/call", params: { name: "s__wait" } });
    await started(1);
    await send({ method: "notifications/cancelled", params: { requestId: 7 } });
    expect(seen[0]!.aborted).toBe(true);
    await first;

    const second = send({ id: 8, method: "tools/call", params: { name: "s__wait" } });
    await started(2);
    proxy.close();
    expect(seen[1]!.aborted).toBe(true);
    await second;
  });

  it("are served only to the token, and not run for a caller that has left", async () => {
    let waiting!: (signal: AbortSignal) => void;
    const called = new Promise<AbortSignal>((resolve) => (waiting = resolve));
    const slow = tool("mcp__s__wait", (_input, signal) => new Promise<string>((resolve) => (waiting(signal), signal.addEventListener("abort", () => resolve("left")))));
    const proxy = await serveTools([slow], new AbortController().signal);
    const headers = { authorization: `Bearer ${proxy.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" };
    const call = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "s__wait" } });

    expect((await fetch(proxy.url, { method: "POST" })).status).toBe(401);
    // Nothing to say and nothing to read: whatever the protocol answers, the server holds.
    await (await fetch(proxy.url, { headers })).body?.cancel();
    const big = await fetch(proxy.url, { method: "POST", headers, body: "x".repeat(4_000_001) }).then((response) => response.status, () => 413);
    expect(big).toBe(413);
    // A method no web request can carry ends the connection, not the daemon.
    await new Promise<void>((resolve) => request(proxy.url, { method: "TRACE", headers }).on("error", () => resolve()).end());

    const leaving = new AbortController();
    const pending = fetch(proxy.url, { method: "POST", headers, body: call, signal: leaving.signal }).then((response) => response.text()).catch(() => "gone");
    const signal = await called;
    expect(signal.aborted).toBe(false);
    leaving.abort();
    await pending;
    await new Promise((resolve) => signal.aborted ? resolve(null) : signal.addEventListener("abort", resolve));
    proxy.close();
    await expect(fetch(proxy.url, { headers })).rejects.toThrow();
  });
});
