// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentEvent } from "@tandem/core";
import type { StoredEvent } from "@tandem/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { needsOf, type Need } from "../src/dock.ts";
import { NeedsDock } from "../src/NeedsDock.tsx";
import { deriveView } from "../src/view.ts";

afterEach(() => cleanup());

type Entry = [AgentEvent, string?];
const log = (...events: Entry[]): StoredEvent[] => events.map(([event, threadId = null], index) => ({ seq: index + 1, sessionId: "s", at: 1_000 + index, threadId, event }));
const start: Entry = [{ type: "thread-start", title: "Dirty-tree tests", brief: "b" }, "t1"];
const approval = (id: string, extra: object = {}): Entry => [{ type: "approval", approvalId: id, tool: "run_command", path: "/code", reason: "r", preview: "pnpm test", ...extra } as AgentEvent, "t1"];
const ask: Entry[] = [[{ type: "thread-ask", askId: "q1", question: "Mark the two failing tests?" }, "t1"], [{ type: "thread-escalate", askId: "q1" }, "t1"]];
const plan: Entry = [{ type: "plan", planId: "p1", tasks: [{ title: "Trace", brief: "b", edits: true }, { title: "Tests", brief: "b" }] }];
const needs = (live: boolean, ...entries: Entry[]) => needsOf(deriveView(log(...entries), live), live, "Coordinator");

describe("what waits for the user", () => {
  it("lists approvals, questions the coordinator could not answer, and a plan that has not started, in order", () => {
    const list = needs(true, plan, start, approval("a1"), ...ask);
    expect(list.map((need) => [need.kind, need.title])).toEqual([["plan", "Start 2 threads?"], ["approval", "Dirty-tree tests wants to run a command"], ["ask", "Dirty-tree tests asks you"]]);
    expect(list[0]!.detail).toBe("edits · Trace\nreads · Tests");
    expect(list[1]!.options.map((option) => option.label)).toEqual(["Allow once", "Allow for this plan", "Deny"]);
  });

  it("offers always only where a rule can be saved, and no plan-wide yes for memory or media", () => {
    const list = needs(true, start, approval("a1", { tool: "write_file", path: "/code · src", remember: true }), approval("a2", { tool: "remember" }), approval("a3", { tool: "generate_images" }));
    expect(list.map((need) => need.options.map((option) => option.label))).toEqual([["Allow once", "Allow for this plan", "Always for /code", "Deny"], ["Allow once", "Deny"], ["Allow once", "Deny"]]);
    expect(list[0]!.title).toBe("Dirty-tree tests wants to change /code · src");
    // An approval outside a thread is the coordinator's own.
    expect(needs(true, [{ type: "approval", approvalId: "a9", tool: "run_command", path: "/code", reason: "r", preview: "ls" }])[0]!.who).toBe("Coordinator");
  });

  it("asks about a push with its commits, and offers nothing wider than that push", () => {
    const [push] = needs(true, [{ type: "approval", approvalId: "g1", tool: "git push", path: "claude/restore", reason: "Push 2 commits to claude/restore? PR #41 is yours.", preview: "a41c9e0 Fix\nb52d1f1 Merge main" }]);
    expect(push).toMatchObject({ who: "Coordinator", title: "Push 2 commits to claude/restore? PR #41 is yours.", detail: "a41c9e0 Fix\nb52d1f1 Merge main" });
    expect(push!.options.map((option) => option.label)).toEqual(["Push", "Don't push"]);
  });

  it("leaves out what was answered, a single thread's own title, and everything once nobody is waiting", () => {
    const answered = needs(true, plan, start, approval("a1"), [{ type: "approval-answer", approvalId: "a1", answer: "once" }, "t1"], [{ type: "plan-answer", planId: "p1", approved: true }]);
    expect(answered).toEqual([]);
    expect(needs(false, plan, start, approval("a1"))).toEqual([]);
    expect(needs(true, [{ type: "plan", planId: "p2", tasks: [{ title: "One", brief: "b" }] }])[0]!.title).toBe("Start thread?");
  });
});

describe("the dock above the composer", () => {
  const some: Need[] = [
    { id: "a1", kind: "approval", who: "A", title: "A wants to run a command", detail: "pnpm test", options: [{ label: "Allow once", value: { type: "approval", id: "a1", answer: "once" } }, { label: "Deny", value: { type: "approval", id: "a1", answer: "deny" } }] },
    { id: "q1", kind: "ask", who: "B", title: "B asks you", detail: "Mark them?", options: [{ label: "Let the coordinator decide", value: { type: "ask", id: "q1", text: null } }], freeText: { id: "q1" } },
    { id: "p1", kind: "plan", who: "C", title: "Start 2 threads?", detail: "reads · x", options: [{ label: "Approve plan", value: { type: "plan", id: "p1", approved: true } }] },
  ];
  const dock = () => screen.getByRole("region", { name: "Needs you" });
  const show = (list: Need[] = some) => {
    const onSend = vi.fn();
    const view = render(<NeedsDock needs={list} onSend={onSend} />);
    return { onSend, view };
  };

  it("shows nothing when nothing waits", () => {
    show([]);
    expect(screen.queryByRole("region", { name: "Needs you" })).toBeNull();
  });

  it("picks by number, saves and goes on, and sends everything saved at once from the last one", async () => {
    const { onSend } = show();
    const me = userEvent.setup();
    expect(screen.getByText("3 need you")).toBeTruthy();
    // Nothing picked, nothing to save.
    expect((screen.getByRole("button", { name: /Save & next/ }) as HTMLButtonElement).disabled).toBe(true);
    dock().focus();
    await me.keyboard("2");
    await me.keyboard("{Meta>}{Enter}{/Meta}");
    expect(screen.getByText("3 need you · 1 saved")).toBeTruthy();
    expect(screen.getByText("saved: Deny")).toBeTruthy();
    // The cursor moved to the next one that is not saved.
    expect(screen.getByText("B asks you")).toBeTruthy();
    await me.type(screen.getByRole("textbox", { name: "Your answer" }), "Yes, both{Meta>}{Enter}{/Meta}");
    expect(screen.getByText("3 need you · 2 saved")).toBeTruthy();
    expect(onSend).not.toHaveBeenCalled();
    await me.keyboard("{Meta>}{Enter}{/Meta}");
    await me.click(screen.getByRole("button", { name: "1 Approve plan" }));
    await me.click(screen.getByRole("button", { name: /Send 3/ }));
    expect(onSend).toHaveBeenCalledWith([
      { type: "approval", id: "a1", answer: "deny" },
      { type: "ask", id: "q1", text: "Yes, both" },
      { type: "plan", id: "p1", approved: true },
    ]);
  });

  it("sends one answer by itself when it is the only one", async () => {
    const { onSend } = show([some[0]!]);
    const me = userEvent.setup();
    await me.click(screen.getByRole("button", { name: "1 Allow once" }));
    await me.click(screen.getByRole("button", { name: /Send/ }));
    expect(onSend).toHaveBeenCalledWith([{ type: "approval", id: "a1", answer: "once" }]);
    expect(screen.getByText("1 needs you")).toBeTruthy();
  });

  it("lets the coordinator decide by pick, and ignores an empty or out of range pick", async () => {
    const { onSend } = show([some[1]!]);
    const me = userEvent.setup();
    dock().focus();
    await me.keyboard("5");
    expect((screen.getByRole("button", { name: /Send/ }) as HTMLButtonElement).disabled).toBe(true);
    await me.type(screen.getByRole("textbox", { name: "Your answer" }), "  ");
    expect((screen.getByRole("button", { name: /Send/ }) as HTMLButtonElement).disabled).toBe(true);
    await me.click(screen.getByRole("button", { name: "1 Let the coordinator decide" }));
    await me.click(screen.getByRole("button", { name: /Send/ }));
    expect(onSend).toHaveBeenCalledWith([{ type: "ask", id: "q1", text: null }]);
  });

  it("moves with the arrows and skips with Tab, but not while typing, and gives the focus back with Escape", async () => {
    show();
    const me = userEvent.setup();
    dock().focus();
    await me.keyboard("{ArrowDown}");
    expect(screen.getByText("B asks you")).toBeTruthy();
    await me.keyboard("{ArrowUp}");
    expect(screen.getByText("A wants to run a command")).toBeTruthy();
    await me.keyboard("{Tab}");
    expect(screen.getByText("B asks you")).toBeTruthy();
    // In the text field the arrows belong to the text.
    screen.getByRole("textbox", { name: "Your answer" }).focus();
    await me.keyboard("{ArrowDown}");
    expect(screen.getByText("B asks you")).toBeTruthy();
    await me.click(screen.getByRole("button", { name: /Skip/ }));
    expect(screen.getByText("Start 2 threads?")).toBeTruthy();
    await me.keyboard("x");
    dock().focus();
    await me.keyboard("{Escape}");
    expect(document.activeElement).not.toBe(dock());
  });

  it("jumps to the dock with ⌘J, and only with ⌘J", () => {
    show();
    fireEvent.keyDown(window, { key: "j" });
    expect(document.activeElement).not.toBe(dock());
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    expect(document.activeElement).toBe(dock());
    fireEvent.keyDown(window, { key: "k", metaKey: true });
  });

  it("hides one without answering, undoes that, and reopens what stays hidden", async () => {
    const { onSend } = show();
    const me = userEvent.setup();
    dock().focus();
    await me.keyboard("{Meta>}{Backspace}{/Meta}");
    expect(screen.getByText("2 need you")).toBeTruthy();
    expect(screen.getByText(/Hidden “A wants to run a command”. It still waits./)).toBeTruthy();
    await me.keyboard("{Meta>}z{/Meta}");
    expect(screen.getByText("3 need you")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    await me.click(screen.getByRole("button", { name: /Dismiss/ }));
    await me.click(screen.getByRole("button", { name: /Undo/ }));
    await me.click(screen.getByRole("button", { name: /Dismiss/ }));
    expect(screen.getByRole("button", { name: "Reopen 1 hidden" })).toBeTruthy();
    await me.click(screen.getByRole("button", { name: "Reopen 1 hidden" }));
    expect(screen.getByText("3 need you")).toBeTruthy();
    await me.click(screen.getByRole("button", { name: /Dismiss/ }));
    await me.keyboard("r");
    expect(screen.getByText("3 need you")).toBeTruthy();
    // ⌘Z with nothing to undo, and ⌘⌫ with nothing waiting, do nothing.
    await me.keyboard("{Meta>}z{/Meta}");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("drops what was answered elsewhere, and handles the last one hidden", async () => {
    const { view } = show([some[0]!, some[2]!]);
    const me = userEvent.setup();
    dock().focus();
    await me.keyboard("1{Meta>}{Enter}{/Meta}");
    view.rerender(<NeedsDock needs={[some[2]!]} onSend={vi.fn()} />);
    expect(screen.getByText("1 needs you")).toBeTruthy();
    await me.click(screen.getByRole("button", { name: /Dismiss/ }));
    expect(screen.getByText("0 need you")).toBeTruthy();
    await me.keyboard("{Meta>}{Backspace}{/Meta}");
    await me.keyboard("{ArrowDown}");
    fireEvent.keyDown(dock(), { key: "Tab" });
  });
});
