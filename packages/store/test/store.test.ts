import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ensureStorage, openStore } from "../src/index.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-store-")));
symlinkSync(root, path.join(root, "alias"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const folder = { path: path.join(root, "alias"), access: "rw" as const, trusted: true };

describe("ensureStorage", () => {
  it("makes the folder only, and keeps what is there", () => {
    const storage = ensureStorage(path.join(root, "Tandem"));
    mkdirSync(path.join(storage, "memory"));
    writeFileSync(path.join(storage, "memory", "AGENTS.md"), "x");
    ensureStorage(storage);
    expect(readdirSync(storage)).toEqual(["memory"]);
    expect(existsSync(path.join(storage, "memory", "AGENTS.md"))).toBe(true);
  });
});

describe("store", () => {
  it("keeps checkpoints through undo and redo", () => {
    const store = openStore(":memory:");
    const session = store.createSession(null);
    const a = { path: "/a", before: null, after: "h1", written: "one" };
    const b = { path: "/b", before: "old", after: "h2", written: "new" };
    store.addChange(session.id, 7, a);
    store.addChange(session.id, 7, b);
    store.removeChange(store.addChange(session.id, 7, { ...a, path: "/c" }));
    const kept = { sessionId: session.id, undone: false, replaced: null };
    expect(store.checkpoint(7)).toEqual([{ ...kept, ...a }, { ...kept, ...b }]);
    store.markUndone(7, [{ path: "/b", replaced: "new" }]);
    expect(store.checkpoint(7)).toEqual([{ ...kept, ...a }, { ...kept, ...b, undone: true, replaced: "new" }]);
    store.markRedone(7);
    expect(store.checkpoint(7)[1]).toEqual({ ...kept, ...b });
    store.close();
  });
  it("keeps projects, sessions, messages, threads and events across restarts", () => {
    const file = path.join(root, "state.db");
    let store = openStore(file);
    const project = store.createProject("Tandem app", [folder, { ...folder, path: root + "/x", trusted: false }]);
    expect(project.folders[0]!.path).toBe(root);
    const session = store.createSession(project.id);
    const chat = store.createSession(null);
    const origin = store.addMessage(session.id, { role: "user", text: "hi" });
    expect([store.mentions("hi"), store.mentions("nothing like this")]).toEqual([true, false]);
    const thread = store.createThread({ sessionId: session.id, originMessage: origin, title: "t", brief: "b" });
    const done = store.createThread({ sessionId: session.id, originMessage: origin, title: "u", brief: "b" });
    store.finishThread(done.id, "completed", "found it");
    const first = store.addEvent(session.id, null, { type: "text", text: "a" });
    store.addEvent(session.id, thread.id, { type: "cancelled" });
    store.close();

    store = openStore(file);
    expect(store.projects()).toEqual([project]);
    expect(store.project(project.id)).toEqual(project);
    expect(store.session(session.id)).toEqual(session);
    expect(store.session(chat.id)).toEqual(chat);
    expect(store.messages(session.id)).toEqual([{ role: "user", text: "hi" }]);
    expect(store.threads(session.id).map((t) => [t.status, t.result])).toEqual([
      ["interrupted", ""],
      ["completed", "found it"],
    ]);
    expect(store.events(session.id)).toHaveLength(2);
    expect(store.events(session.id)[0]!.at).toBeGreaterThan(0);
    store.createSession(null);
    const newer = store.createSession(null);
    store.addMessage(newer.id, { role: "user", text: `${"x".repeat(100)}\nmore` });
    // Empty conversations are not listed; the newest comes first, named after its first message.
    expect(store.sessions().map((entry) => entry.id)).toEqual([newer.id, session.id]);
    expect(store.sessions()[0]).toEqual({ id: newer.id, projectId: null, title: "x".repeat(80), mode: "manual" });
    expect(store.events(session.id, first.seq)).toMatchObject([{ threadId: thread.id, event: { type: "cancelled" } }]);
    store.close();
  });

  it("keeps the mode of a chat, which its threads follow unless they have their own", () => {
    const store = openStore(":memory:");
    expect(store.createSession(null).mode).toBe("manual");
    const { id } = store.createSession(null, "auto");
    const origin = store.addMessage(id, { role: "user", text: "hi" });
    const thread = store.createThread({ sessionId: id, originMessage: origin, title: "t", brief: "b" });
    expect([store.session(id)!.mode, store.modeOf(id, null), store.modeOf(id, thread.id)]).toEqual(["auto", "auto", "auto"]);
    store.setThreadMode(thread.id, "manual");
    store.setMode(id, "bypass");
    expect([store.modeOf(id, null), store.modeOf(id, thread.id), store.threads(id)[0]!.mode]).toEqual(["bypass", "manual", "manual"]);
    store.setThreadMode(thread.id, null);
    expect(store.modeOf(id, thread.id)).toBe("bypass");
    store.close();
  });

  it("rejects bad names and leaves nothing behind when a project fails", () => {
    const store = openStore(":memory:");
    for (const name of ["", "../x", "a/b", ".hidden"]) {
      expect(() => store.createProject(name, [])).toThrow("invalid project name");
    }
    store.createProject("a", []);
    expect(() => store.createProject("a", [])).toThrow("UNIQUE");
    expect(() => store.createProject("b", [folder, folder])).toThrow("UNIQUE");
    expect(store.projects().map((project) => project.name)).toEqual(["a"]);
    store.close();
  });
});

describe("saved rules", () => {
  it("go stale when files under their project may have changed", () => {
    const store = openStore(":memory:");
    const base = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-rules-")));
    const folder = (name: string) => [{ path: base + "/" + name, access: "rw" as const, trusted: true }];
    mkdirSync(path.join(base, "a"));
    mkdirSync(path.join(base, "ab"));
    const a = store.createProject("a", folder("a"));
    const b = store.createProject("ab", folder("ab"));
    store.saveRule(a.id, ["pnpm", "test"], "the coordinator", store.revision(a.id));
    store.saveRule(b.id, ["pnpm", "test"], "Tests", store.revision(b.id));
    const stale = () => store.rules().map((rule) => rule.stale);

    // A sibling whose name only starts the same way is left alone.
    store.touch([base + "/a/src/x.ts"]);
    expect(stale()).toEqual([true, false]);
    // A folder above both covers both.
    store.touch([base]);
    expect(stale()).toEqual([true, true]);
    store.renewRule(a.id, ["pnpm", "test"]);
    store.ruleUsed(a.id, ["pnpm", "test"]);
    expect(store.rules()[0]).toMatchObject({ project: "a", stale: false, uses: 1, usedAt: expect.any(Number) });
    // Saving again keeps one rule, as approved now or as long ago as that approval.
    expect(store.saveRule(a.id, ["pnpm", "test"], "other", 0)).toMatchObject({ stale: true, origin: "the coordinator" });
    expect(store.rules()).toHaveLength(2);
    expect(store.removeRule(store.rules()[0]!.id)).toBe(true);
    expect(store.removeRule(999)).toBe(false);
    store.close();
    rmSync(base, { recursive: true, force: true });
  });
});

describe("project settings", () => {
  it("start as defaults, are kept, and changing folders makes saved rules ask again", () => {
    const store = openStore(":memory:");
    const directory = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-folders-")));
    const app = store.createProject("app", [{ path: directory, access: "rw", trusted: true }]);
    expect(store.projectSettings(app.id)).toEqual({ language: null, worktrees: true, context: [] });
    expect(store.projectSettings("none").worktrees).toBe(true);
    store.saveProjectSettings(app.id, { language: "English", worktrees: false, context: [] });
    expect(store.projectSettings(app.id)).toMatchObject({ language: "English", worktrees: false });

    store.saveRule(app.id, ["ls"], "you", store.revision(app.id));
    expect(store.rules()[0]!.stale).toBe(false);
    store.setFolders(app.id, [{ path: directory, access: "ro", trusted: false }]);
    expect(store.project(app.id)!.folders).toEqual([{ path: directory, access: "ro", trusted: false }]);
    expect(store.rules()[0]!.stale).toBe(true);
    // A list that cannot be saved changes nothing.
    const twice = { path: directory, access: "rw" as const, trusted: true };
    expect(() => store.setFolders(app.id, [twice, twice])).toThrow("UNIQUE");
    expect(store.project(app.id)!.folders).toHaveLength(1);
    rmSync(directory, { recursive: true, force: true });
    store.close();
  });
});


describe("plan windows", () => {
  it("keeps the last reading of each, and what the user said about it", () => {
    const store = openStore(":memory:");
    const session = store.createSession(null);
    const report = (used: number | null, resetsAt: number) =>
      store.addEvent(session.id, null, { type: "quota", agent: "Claude Code", windows: [{ kind: "five_hour", used, resetsAt, blocked: false }] });
    report(0.5, 100);
    store.passQuota("Claude Code");
    report(null, 100);
    expect(store.quota()).toMatchObject([{ agent: "Claude Code", used: 0.5, resetsAt: 100, blocked: false, passed: true }]);
    // A new window starts from nothing.
    report(null, 200);
    expect(store.quota()).toMatchObject([{ used: null, resetsAt: 200, passed: false }]);
  });
});

describe("find", () => {
  it("looks through what was said and what threads did, ignoring case", () => {
    const store = openStore(":memory:");
    const project = store.createProject("app", [folder]);
    const inside = store.createSession(project.id);
    const plain = store.createSession(null);
    store.addMessage(inside.id, { role: "user", text: "Make restore safe\nplease" });
    store.addMessage(plain.id, { role: "user", text: "Hello" });
    store.addMessage(plain.id, { role: "assistant", text: "Restoring needs care", toolCalls: [] });
    store.addMessage(plain.id, { role: "tool", callId: "1", name: "read_file", output: "quokka", isError: false });
    const thread = store.createThread({ sessionId: inside.id, originMessage: 1, title: "Trace git", brief: "read RESTORE.ts" });
    store.addEvent(inside.id, thread.id, { type: "failed", reason: "x" });

    const all = store.find("restore", undefined, 10);
    expect(all.chats.map((chat) => chat.title)).toEqual(["Make restore safe"]);
    expect(store.find("restor", undefined, 10).chats.map((chat) => chat.title)).toEqual(["Make restore safe", "Hello"]);
    expect(all.threads).toEqual([expect.objectContaining({ id: thread.id, projectId: project.id, status: "running", at: expect.any(Number) })]);
    expect(store.find("", project.id, 10).chats).toHaveLength(1);
    expect(store.find("", undefined, 1).chats).toHaveLength(1);
    // What tools printed is not something the user or a model said.
    expect(store.find("quokka", undefined, 10)).toEqual({ chats: [], threads: [] });
    store.close();
  });
  it("keeps jobs and how their runs ended, and does not call a cut-off run done", () => {
    const file = path.join(root, "jobs.db");
    let store = openStore(file);
    const project = store.createProject("jobs app", [folder]);
    const schedule = { every: "day", at: "02:00" } as const;
    const job = store.addJob({ name: "Nightly", prompt: "Check", schedule, projectId: project.id, model: null, lastDue: 5 }, 10);
    expect(job).toEqual({ id: job.id, name: "Nightly", prompt: "Check", schedule, projectId: project.id, model: null, enabled: true, lastDue: 5, createdAt: 10 });
    expect(store.updateJob("nope", { name: "x" })).toBeUndefined();
    expect(store.updateJob(job.id, { enabled: false, model: "openai:gpt-test", lastDue: 9 })).toMatchObject({ enabled: false, model: "openai:gpt-test", lastDue: 9, name: "Nightly" });
    const finished = store.startRun(job.id, 20);
    store.finishRun(finished, "done", "ok");
    store.startRun(job.id, 30);
    expect(store.runs(job.id, 5).map((each) => [each.at, each.status])).toEqual([[30, "running"], [20, "done"]]);
    expect(store.runs(job.id, 1)).toHaveLength(1);
    store.close();

    store = openStore(file);
    expect(store.runs(job.id, 5).map((each) => each.status)).toEqual(["interrupted", "done"]);
    expect(store.jobs().map((each) => each.id)).toEqual([job.id]);
    expect(store.updateWatch("nope", { enabled: false })).toBeUndefined();
    expect(store.removeJob(job.id)).toBe(true);
    expect(store.removeJob(job.id)).toBe(false);
    expect([store.jobs(), store.runs(job.id, 5)]).toEqual([[], []]);
    store.close();
  });
});
