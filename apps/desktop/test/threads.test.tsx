// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoredEvent } from "@tandem/store";
import type { AgentEvent } from "@tandem/core";
import { ThreadsPanel } from "../src/Threads.tsx";
import { deriveView } from "../src/view.ts";

afterEach(() => cleanup());

type Entry = [AgentEvent, string?];
const log = (...events: Entry[]): StoredEvent[] =>
  events.map(([event, threadId = null], index) => ({ seq: index + 1, sessionId: "s", at: 1_000 + index, threadId, event }));

function open(...events: Entry[]) {
  const view = deriveView(log(...events), true);
  render(<ThreadsPanel onLink={vi.fn()} threads={[...view.threads.values()]} selected="t1" model="claude" now={5_000} full={false} tabs={null} onSelect={vi.fn()} onClose={vi.fn()} onOpen={vi.fn()} onRemove={vi.fn()} onStop={vi.fn()} onAdd={vi.fn(async () => true)} onStartWaiting={vi.fn()} findings={[]} chatMode="auto" threadModes={{}} onMode={vi.fn()} onPause={vi.fn()} onCoordinator={vi.fn()} />);
  return within(screen.getByRole("region", { name: "Tasks" }));
}

describe("what a thread says to the coordinator", () => {
  const start: Entry = [{ type: "thread-start", title: "Dirty-tree tests", brief: "b" }, "t1"];
  const asked: Entry = [{ type: "thread-ask", askId: "q1", question: "Mark the two failing tests?" }, "t1"];

  it("marks the thread as waiting for the user from the escalation until the answer", () => {
    const waiting = deriveView(log(start, asked, [{ type: "thread-escalate", askId: "q1" }, "t1"]), true);
    expect(waiting.threads.get("t1")!.needsYou).toBe(true);
    expect(waiting.items.find((item) => item.kind === "ask")).toMatchObject({ escalated: true, answer: null });
    const answered = deriveView(log(start, asked, [{ type: "thread-escalate", askId: "q1" }, "t1"], [{ type: "thread-answer", askId: "q1", answer: "Mark them.", source: "you", waitedMs: 8 }, "t1"]), true);
    expect(answered.threads.get("t1")!.needsYou).toBe(false);
    expect(answered.items.find((item) => item.kind === "ask")).toMatchObject({ answer: "Mark them.", source: "you" });
  });

  it("keeps the thread waiting while an approval is open after a question was answered", () => {
    const approval: Entry = [{ type: "approval", approvalId: "a1", tool: "edit_file", path: "/x", reason: "r", preview: "p" }, "t1"];
    const view = deriveView(
      log(start, approval, asked, [{ type: "thread-escalate", askId: "q1" }, "t1"], [{ type: "thread-answer", askId: "q1", answer: "ok", source: "you", waitedMs: 1 }, "t1"]),
      true,
    );
    expect(view.threads.get("t1")!.needsYou).toBe(true);
    // An answer the coordinator gave itself never held the thread.
    const quick = deriveView(log(start, approval, asked, [{ type: "thread-answer", askId: "q1", answer: "ok", source: "coordinator", waitedMs: 1 }, "t1"]), true);
    expect(quick.threads.get("t1")!.needsYou).toBe(true);
  });

  it("lists what it asked, what answered and its notes in the thread panel", () => {
    const view = deriveView(
      log(
        start,
        asked,
        [{ type: "thread-answer", askId: "q1", answer: "Yes, mark them.", source: "coordinator", waitedMs: 2 }, "t1"],
        [{ type: "thread-ask", askId: "q2", question: "Delete the lock?" }, "t1"],
        [{ type: "thread-escalate", askId: "q2" }, "t1"],
        [{ type: "thread-answer", askId: "q2", answer: "Keep it.", source: "you", waitedMs: 2 }, "t1"],
        [{ type: "thread-ask", askId: "q3", question: "And the cache?" }, "t1"],
        [{ type: "thread-answer", askId: "q3", answer: "", source: "none", waitedMs: 2 }, "t1"],
        [{ type: "thread-note", text: "It also writes .tandem/lock." }, "t1"],
      ),
      true,
    );
    render(<ThreadsPanel onLink={vi.fn()} threads={[...view.threads.values()]} selected="t1" model="claude" now={5_000} full={false} tabs={null} onSelect={vi.fn()} onClose={vi.fn()} onOpen={vi.fn()} onRemove={vi.fn()} onStop={vi.fn()} onAdd={vi.fn(async () => true)} onStartWaiting={vi.fn()} findings={[]} chatMode="auto" threadModes={{}} onMode={vi.fn()} onPause={vi.fn()} onCoordinator={vi.fn()} />);
    const talk = within(screen.getByRole("region", { name: "With the coordinator" }));
    expect(talk.getAllByText(/Asked the coordinator/)).toHaveLength(3);
    talk.getByText("Yes, mark them.");
    talk.getByText("Coordinator answered");
    talk.getByText("You answered");
    // Nobody answered the last one, so nothing is shown as an answer.
    expect(talk.getAllByText(/answered$/)).toHaveLength(2);
    talk.getByText("It also writes .tandem/lock.");
  });
});

describe("what the coordinator passes to a running thread", () => {
  const start: Entry = [{ type: "thread-start", title: "Dirty-tree tests", brief: "b" }, "t1"];
  const steer = (landed: boolean): Entry => [{ type: "thread-steer", steerId: "s1", text: "Skip Windows paths.", landed }, "t1"];
  const panel = (view: ReturnType<typeof deriveView>) =>
    render(<ThreadsPanel onLink={vi.fn()} threads={[...view.threads.values()]} selected="t1" model="claude" now={5_000} full={false} tabs={null} onSelect={vi.fn()} onClose={vi.fn()} onOpen={vi.fn()} onRemove={vi.fn()} onStop={vi.fn()} onAdd={vi.fn(async () => true)} onStartWaiting={vi.fn()} findings={[]} chatMode="auto" threadModes={{}} onMode={vi.fn()} onPause={vi.fn()} onCoordinator={vi.fn()} />);

  it("waits for the step to end, then shows as landed, as one item", () => {
    const waiting = deriveView(log(start, steer(false)), true);
    expect(waiting.items.filter((item) => item.kind === "steer")).toHaveLength(1);
    panel(waiting);
    within(screen.getByRole("region", { name: "With the coordinator" })).getByText("Waiting for the current step to end");
    const landed = deriveView(log(start, steer(false), steer(true)), true);
    expect(landed.items.filter((item) => item.kind === "steer")).toMatchObject([{ landed: true }]);
    expect(landed.threads.get("t1")!.talk).toHaveLength(1);
  });

  it("says when the thread ended before it was taken in", () => {
    panel(deriveView(log(start, steer(false), [{ type: "thread-end", status: "failed" }, "t1"]), true));
    within(screen.getByRole("region", { name: "With the coordinator" })).getByText("Not delivered: the thread ended first");
  });

  it("says that an outside agent takes it between tasks", () => {
    const view = deriveView(log([{ type: "thread-start", title: "Dirty-tree tests", brief: "b", runtime: "Codex CLI" }, "t1"], steer(true)), true);
    panel(view);
    screen.getByText(/Codex CLI runs through ACP: a steer lands between tasks/);
    screen.getByText("Landed");
  });
});

describe("what can be done to a running thread", () => {
  const start: Entry = [{ type: "thread-start", title: "Dirty-tree tests", brief: "b" }, "t1"];
  const background = { running: [{ planId: "p", index: 0, title: "Dirty-tree tests", threads: ["t1"] }], waiting: [], slots: 2 };
  const handlers = () => ({ onPause: vi.fn(), onCoordinator: vi.fn(), onStop: vi.fn(), onMode: vi.fn(), chatMode: "auto" as const, threadModes: {} as Record<string, "manual" | "auto" | "bypass"> });
  const show = (entries: Entry[], on = handlers(), findings: Parameters<typeof ThreadsPanel>[0]["findings"] = [], selected: string | null = "t1") => {
    const view = deriveView(log(...entries), true);
    render(<ThreadsPanel onLink={vi.fn()} threads={[...view.threads.values()]} selected={selected} model="claude" now={5_000} full={false} tabs={null} background={background} onSelect={vi.fn()} onClose={vi.fn()} onOpen={vi.fn()} onRemove={vi.fn()} onAdd={vi.fn(async () => true)} onStartWaiting={vi.fn()} findings={findings} {...on} />);
    return { on, view };
  };
  const menu = async (name: string) => {
    const me = userEvent.setup();
    await me.click(screen.getByRole("button", { name: "Thread actions" }));
    await me.click(screen.getByRole("menuitem", { name }));
  };

  it("asks the coordinator for what it is doing, and sends a pause and a stop by itself", async () => {
    const { on } = show([start]);
    await menu("Ask what it’s doing");
    expect(on.onCoordinator).toHaveBeenCalledWith('What is the thread "Dirty-tree tests" doing right now?');
    expect(screen.queryByRole("menu")).toBeNull();
    await menu("Pause after this step");
    expect(on.onPause).toHaveBeenCalledWith("t1", true);
    await menu("Stop this thread others keep running");
    expect(on.onStop).toHaveBeenCalledWith("t1");
  });

  it("puts the steer form away when the menu closes, by the button, Escape or a click outside, and focuses it when it opens", async () => {
    show([start]);
    const me = userEvent.setup();
    const open = async () => {
      await me.click(screen.getByRole("button", { name: "Thread actions" }));
      await me.click(screen.getByRole("menuitem", { name: "Steer through the coordinator…" }));
    };
    await open();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "What to tell it" }));
    await me.click(screen.getByRole("button", { name: "Thread actions" }));
    expect(screen.queryByRole("menu")).toBeNull();
    await me.click(screen.getByRole("button", { name: "Thread actions" }));
    expect(screen.queryByRole("textbox", { name: "What to tell it" })).toBeNull();
    await me.click(screen.getByRole("menuitem", { name: "Steer through the coordinator…" }));
    await me.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    await open();
    await me.click(screen.getByTestId("menu-backdrop"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("steers through the coordinator, in the user's own words, and keeps an empty one from going", async () => {
    const { on } = show([start]);
    const me = userEvent.setup();
    await menu("Steer through the coordinator…");
    await me.type(screen.getByRole("textbox", { name: "What to tell it" }), "   {Enter}");
    expect(on.onCoordinator).not.toHaveBeenCalled();
    await me.type(screen.getByRole("textbox", { name: "What to tell it" }), 'skip "Windows" paths{Enter}');
    expect(on.onCoordinator).toHaveBeenCalledWith('Tell the thread "Dirty-tree tests": skip "Windows" paths');
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("says that it will pause and that it has, and offers to go on", async () => {
    const asked = show([start, [{ type: "thread-pause", state: "requested" }, "t1"]]);
    screen.getByText("Pausing after this step");
    await menu("Resume");
    expect(asked.on.onPause).toHaveBeenCalledWith("t1", false);
    cleanup();
    const held = show([start, [{ type: "thread-pause", state: "requested" }, "t1"], [{ type: "thread-pause", state: "paused" }, "t1"]]);
    screen.getByText("Paused");
    expect(held.view.threads.get("t1")!.pause).toBe("paused");
    cleanup();
    expect(show([start, [{ type: "thread-pause", state: "requested" }, "t1"], [{ type: "thread-pause", state: "resumed" }, "t1"]]).view.threads.get("t1")!.pause).toBeUndefined();
  });

  it("shows pausing and paused in the list of threads", () => {
    show([start, [{ type: "thread-pause", state: "requested" }, "t1"]], handlers(), [], null);
    screen.getByText("pausing after this step");
    cleanup();
    show([start, [{ type: "thread-pause", state: "paused" }, "t1"]], handlers(), [], null);
    screen.getByText("paused");
  });

  it("lists what the coordinator passed from one thread to another, and that threads never message each other", () => {
    const view = deriveView(log([{ type: "finding", from: "Restore safety", to: "Dirty-tree tests", text: "restore() reads no status first." }]), true);
    expect(view.items).toMatchObject([{ kind: "finding", from: "Restore safety", to: "Dirty-tree tests" }]);
    show([start], handlers(), view.items.filter((item) => item.kind === "finding") as never, null);
    const shared = within(screen.getByRole("region", { name: "Shared between threads" }));
    shared.getByText("restore() reads no status first.");
    shared.getByText(/Restore safety → Dirty-tree tests/);
    shared.getByText(/Threads never message each other/);
  });
});

describe("a thread's tasks", () => {
  it("shows a failed task, the ones after it as skipped, and who each is for", () => {
    const tasks = open(
      [{ type: "thread-start", title: "Restore", brief: "Make it safe", edits: true, tasks: [{ title: "One" }, { title: "Two", edits: true, after: [1] }, { title: "Three", after: [1, 2] }, { title: "Four", after: [1, 2, 3] }] }, "t1"],
      [{ type: "task-start", n: 1 }, "t1"],
      [{ type: "task-end", n: 1, status: "completed" }, "t1"],
      [{ type: "task-start", n: 2 }, "t1"],
      [{ type: "task-end", n: 2, status: "failed" }, "t1"],
      [{ type: "task-end", n: 3, status: "skipped" }, "t1"],
      [{ type: "task-end", n: 4, status: "cancelled" }, "t1"],
    );
    tasks.getByText("Tasks · 1 of 4 done");
    expect(tasks.queryByText(/Now on task/)).toBeNull();
    tasks.getByText("Executor · writes, asks first · after 1");
    tasks.getByText("Researcher · read only · after 1 and 2 · skipped");
    tasks.getByText("Researcher · read only · after 1, 2 and 3");
    expect(tasks.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText("Scope")).toBeTruthy();
  });

  it("ignores a task event for a task the thread does not have", () => {
    const view = deriveView(log([{ type: "thread-start", title: "Look", brief: "b" }, "t1"], [{ type: "task-start", n: 1 }, "t1"], [{ type: "task-end", n: 9, status: "failed" }, "t1"]), true);
    expect(view.threads.get("t1")!.tasks).toBeUndefined();
  });

  it("adds what the user says to a thread of one task as the next task, and to one with tasks at the end", () => {
    const solo = deriveView(
      log(
        [{ type: "thread-start", title: "Look", brief: "b" }, "t1"],
        [{ type: "task-added", n: 2, title: "Also docs", brief: "docs too", edits: false }, "t1"],
      ),
      true,
    );
    expect(solo.threads.get("t1")!.tasks!.map((task) => [task.title, task.status])).toEqual([["Look", "running"], ["Also docs", "waiting"]]);
    const first = solo.threads.get("t1")!;
    const later = deriveView(log([{ type: "thread-start", title: "Look", brief: "b" }, "t1"], [{ type: "task-added", n: 2, title: "Also docs", brief: "x", edits: true }, "t1"], [{ type: "task-end", n: 1, status: "completed" }, "t1"], [{ type: "task-start", n: 2 }, "t1"]), true);
    expect(later.threads.get("t1")!.tasks!.map((task) => task.status)).toEqual(["completed", "running"]);
    expect(first.tasks![1]).toMatchObject({ brief: "docs too", edits: false });
    const planned = deriveView(log([{ type: "thread-start", title: "Many", brief: "b", tasks: [{ title: "One" }] }, "t1"], [{ type: "task-added", n: 2, title: "Two", brief: "b", edits: true }, "t1"]), true);
    expect(planned.threads.get("t1")!.tasks!.map((task) => [task.title, task.edits])).toEqual([["One", false], ["Two", true]]);
  });

  it("lets the user message a thread that still runs, and nothing empty", async () => {
    const view = deriveView(log([{ type: "thread-start", title: "Look", brief: "b" }, "t1"]), true);
    const onAdd = vi.fn(async () => true);
    const background = { running: [{ planId: "p", index: 0, title: "Look", threads: ["t1"] }], waiting: [], slots: 3 };
    const render_ = () =>
      render(<ThreadsPanel onLink={vi.fn()} threads={[...view.threads.values()]} selected="t1" model="claude" now={5_000} full={false} tabs={null} background={background} onSelect={vi.fn()} onClose={vi.fn()} onOpen={vi.fn()} onRemove={vi.fn()} onStop={vi.fn()} onAdd={onAdd} onStartWaiting={vi.fn()} findings={[]} chatMode="auto" threadModes={{}} onMode={vi.fn()} onPause={vi.fn()} onCoordinator={vi.fn()} />);
    render_();
    const me = userEvent.setup();
    await me.click(screen.getByRole("button", { name: "Add as a task" }));
    expect(onAdd).not.toHaveBeenCalled();
    await me.type(screen.getByRole("textbox", { name: "Message this thread" }), "and the docs{Enter}");
    expect(onAdd).toHaveBeenCalledWith("t1", "and the docs");
    await vi.waitFor(() => expect(screen.getByRole("textbox", { name: "Message this thread" })).toHaveProperty("value", ""));
    // When the thread cannot take it, the words stay.
    onAdd.mockResolvedValueOnce(false);
    await me.type(screen.getByRole("textbox", { name: "Message this thread" }), "too late{Enter}");
    await vi.waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("textbox", { name: "Message this thread" })).toHaveProperty("value", "too late");
    cleanup();
    // A thread that is not running in the background has no box.
    render(<ThreadsPanel onLink={vi.fn()} threads={[...view.threads.values()]} selected="t1" model="claude" now={5_000} full={false} tabs={null} onSelect={vi.fn()} onClose={vi.fn()} onOpen={vi.fn()} onRemove={vi.fn()} onStop={vi.fn()} onAdd={onAdd} onStartWaiting={vi.fn()} findings={[]} chatMode="auto" threadModes={{}} onMode={vi.fn()} onPause={vi.fn()} onCoordinator={vi.fn()} />);
    expect(screen.queryByRole("textbox", { name: "Message this thread" })).toBeNull();
  });

  it("shows no tasks for a thread that is one piece of work", () => {
    const view = deriveView(log([{ type: "thread-start", title: "Look", brief: "b" }, "t1"]), true);
    expect(view.threads.get("t1")!.tasks).toBeUndefined();
  });
});
