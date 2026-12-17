import { existsSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ensureStorage, openStore, storageDirectories } from "../src/index.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-store-")));
symlinkSync(root, path.join(root, "alias"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const folder = { path: path.join(root, "alias"), access: "rw" as const, trusted: true };

describe("ensureStorage", () => {
  it("creates the layout and keeps what is there", () => {
    const storage = ensureStorage(path.join(root, "Tandem"));
    writeFileSync(path.join(storage, "memory", "AGENTS.md"), "x");
    ensureStorage(storage);
    for (const directory of storageDirectories) expect(existsSync(path.join(storage, directory))).toBe(true);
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
    expect(store.sessions()[0]).toEqual({ id: newer.id, projectId: null, title: "x".repeat(80) });
    expect(store.events(session.id, first.seq)).toMatchObject([{ threadId: thread.id, event: { type: "cancelled" } }]);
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
