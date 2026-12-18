// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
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
  render(<ThreadsPanel threads={[...view.threads.values()]} selected="t1" model="claude" now={5_000} full={false} tabs={null} onSelect={vi.fn()} onClose={vi.fn()} onOpen={vi.fn()} onRemove={vi.fn()} onStop={vi.fn()} onStartWaiting={vi.fn()} />);
  return within(screen.getByRole("region", { name: "Tasks" }));
}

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

  it("shows no tasks for a thread that is one piece of work", () => {
    const view = deriveView(log([{ type: "thread-start", title: "Look", brief: "b" }, "t1"]), true);
    expect(view.threads.get("t1")!.tasks).toBeUndefined();
  });
});
