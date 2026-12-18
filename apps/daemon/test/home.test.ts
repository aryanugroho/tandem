import { openStore } from "@tandem/store";
import { describe, expect, it } from "vitest";
import { createActivity, firstName } from "../src/home.ts";

const call = (name: string, input: unknown) => ({ type: "tool-start" as const, call: { id: "1", name, input } });
const approval = (approvalId: string, over: object = {}) => ({ type: "approval" as const, approvalId, tool: "run_command", path: "/p", reason: "Outside the repo", preview: "", ...over });

describe("firstName", () => {
  it("takes the first word of the account's name, or nothing", () => {
    expect(firstName("/bin/echo")).toBe("-F");
    expect(firstName("/usr/bin/false")).toBe("");
  });
});

describe("activity", () => {
  it("tells what runs, what waits and what finished", () => {
    const store = openStore(":memory:");
    const project = store.createProject("app", [{ path: "/p", access: "rw", trusted: true }]);
    const session = store.createSession(project.id);
    store.addMessage(session.id, { role: "user", text: "Make restore safe" });
    const done = store.createThread({ sessionId: session.id, originMessage: 1, title: "Old work", brief: "" });
    store.addEvent(session.id, done.id, { type: "done", text: "" });
    store.finishThread(done.id, "completed", "ok");

    const activity = createActivity();
    activity.begin(session.id);
    expect(activity.home(store).running).toEqual([expect.objectContaining({ title: "Make restore safe", step: "thinking", waiting: false })]);
    activity.note(session.id, null, call("read_file", { path: "restore.ts" }));
    expect(activity.home(store).running[0]!.step).toBe("read file restore.ts");

    activity.note(session.id, null, { type: "plan", planId: "plan", tasks: [{ title: "a", brief: "b" }] });
    expect(activity.home(store).needs).toEqual([expect.objectContaining({ id: "plan", title: "Coordinator wants to start 1 thread", reason: "The plan is waiting for you · app", command: "" })]);
    expect(activity.home(store).running[0]).toMatchObject({ step: "waiting on you", waiting: true });
    activity.note(session.id, null, { type: "plan-answer", planId: "plan", approved: true });
    activity.note(session.id, null, { type: "plan", planId: "two", tasks: [{ title: "a", brief: "b" }, { title: "c", brief: "d" }] });
    expect(activity.home(store).needs[0]!.title).toContain("2 threads");
    activity.note(session.id, null, { type: "plan-answer", planId: "two", approved: false });

    activity.note(session.id, "t1", { type: "thread-start", title: "Trace restore", brief: "" });
    // The coordinator only waits while its threads run.
    expect(activity.home(store).running.map((run) => [run.title, run.step])).toEqual([["Trace restore", "starting"]]);
    activity.note(session.id, "t1", call("run_command", { argv: ["git", "status"] }));
    activity.note(session.id, "t1", approval("a1", { argv: ["git", "commit", "-m", "two words"] }));
    expect(activity.home(store).needs[0]).toMatchObject({ threadId: "t1", title: "Trace restore wants to run a command", command: 'git commit -m "two words"', reason: "Outside the repo · app" });
    activity.note(session.id, "t1", { type: "approval-answer", approvalId: "a1", answer: "once" });
    expect(activity.home(store).needs).toEqual([]);

    // Only a command shown in full and in plain characters can be allowed from Home.
    for (const argv of [["echo", "a‮b"], ["echo", "a\nb"], ["echo", "x".repeat(200)], ["curl", `sk-${"a".repeat(30)}`]]) {
      activity.note(session.id, "t1", approval("a2", { argv }));
      expect(activity.home(store).needs[0]!.command, argv.join(" ")).toBe("");
    }
    activity.note(session.id, "t1", approval("a2", { tool: "write_file", path: "/p/x" }));
    expect(activity.home(store).needs[0]!.title).toBe("Trace restore wants to write x");
    activity.note(session.id, "t1", approval("a2", { tool: "edit_file", path: `/elsewhere/${"d/".repeat(60)}end.ts` }));
    expect(activity.home(store).needs[0]!.title).toMatch(/^Trace restore wants to write ….*\/end\.ts$/);
    activity.note(session.id, "t1", approval("a2", { tool: "mcp", path: "linear · save" }));
    expect(activity.home(store).needs[0]!.title).toBe("Trace restore wants to call linear · save");
    activity.note(session.id, "t1", approval("a2", { tool: "agent", path: "/p/src" }));
    expect(activity.home(store).needs[0]!.title).toBe("Trace restore wants your OK for src");
    activity.note(session.id, "t1", approval("a2", { tool: "read_file", path: "/elsewhere" }));
    expect(activity.home(store).needs[0]!.title).toBe("Trace restore wants to use read file on /elsewhere");
    activity.note(session.id, "t1", approval("a2", { tool: "remember" }));
    expect(activity.home(store).needs[0]!.title).toContain("wants to remember something");

    activity.note(session.id, "t1", { type: "thread-end", status: "completed" });
    activity.note(session.id, "gone", call("read_file", {}));
    activity.note(session.id, null, call("list", undefined));
    expect(activity.home(store).running[0]!.step).toBe("list");
    expect(activity.home(store).chats).toHaveLength(1);
    expect(activity.home(store).threads.map((thread) => thread.title)).toEqual(["Old work"]);
    const other = store.createSession(project.id);
    activity.begin(other.id);
    activity.note(other.id, null, approval("kept"));
    activity.end(session.id);
    expect(activity.home(store).needs.map((need) => need.id)).toEqual(["kept"]);
    activity.end(other.id);
    expect(activity.home(store)).toMatchObject({ running: [], needs: [] });

    // A thread that goes on after its turn keeps its row and its question; they end with it, and nothing is left behind.
    const later = store.createSession(project.id);
    activity.begin(later.id);
    activity.note(later.id, "bg", { type: "thread-start", title: "Background", brief: "" });
    activity.note(later.id, "bg", approval("b1"));
    activity.note(later.id, null, approval("c1"));
    activity.note(later.id, "bg2", { type: "thread-start", title: "Second", brief: "" });
    activity.note(later.id, "bg2", approval("b2"));
    activity.end(later.id);
    expect(activity.home(store).running.map((run) => run.title)).toEqual(["Background", "Second"]);
    expect(activity.home(store).needs.map((need) => need.id)).toEqual(["b1", "b2"]);
    activity.note(later.id, "bg", call("read_file", { path: "a.ts" }));
    activity.begin(later.id);
    expect(activity.home(store).running.map((run) => run.title)).toEqual(["Background", "Second"]);
    activity.end(later.id);
    // One thread ends: what it asked goes, what the other asked stays.
    activity.note(later.id, "bg", { type: "thread-end", status: "cancelled" });
    expect(activity.home(store).needs.map((need) => need.id)).toEqual(["b2"]);
    activity.note(later.id, "bg2", { type: "thread-end", status: "cancelled" });
    expect(activity.home(store)).toMatchObject({ running: [], needs: [] });
    // A thread that speaks when nothing of its conversation is known is not a crash.
    activity.note(later.id, "bg", call("read_file", { path: "a.ts" }));

    // A chat with nothing said yet, outside any project.
    const plain = store.createSession(null);
    activity.begin(plain.id);
    activity.note(plain.id, null, approval("a3", { tool: "write_file", path: "path" }));
    expect(activity.home(store).needs[0]).toMatchObject({ projectId: null, reason: "Outside the repo", title: "Coordinator wants to write path" });
    expect(activity.home(store).running[0]!.title).toBe("New chat");
    store.close();
  });
});
