// @vitest-environment happy-dom
import type { AgentEvent } from "@tandem/core";
import type { StoredEvent } from "@tandem/store";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Block, blocksOf, deriveView, mcpCall, type Step } from "../src/view.ts";
import { rowsOf, Work, WorkRows } from "../src/Work.tsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

let seq = 0;
const stored = (event: AgentEvent, threadId: string | null = null): StoredEvent => ({ seq: ++seq, sessionId: "s", threadId, at: seq * 1000, event });
const say = (text: string) => stored({ type: "text", text });
const start = (id: string, name: string, input: unknown = {}, kind?: string) => stored({ type: "tool-start", call: { id, name, input }, ...(kind ? { kind } : {}) });
const end = (callId: string, over: Partial<Extract<AgentEvent, { type: "tool-end" }>> = {}) => stored({ type: "tool-end", callId, name: "", isError: false, durationMs: 100, ...over });
const ask = (approvalId: string, tool: string, path = "p", thread: string | null = null) => stored({ type: "approval", approvalId, tool, path, reason: "r", preview: "v" }, thread);
const answer = (approvalId: string, given: "once" | "turn" | "deny", thread: string | null = null) => stored({ type: "approval-answer", approvalId, answer: given }, thread);

/** The blocks as words: what is folded in brackets, the rest as its kind or text. */
const shape = (events: StoredEvent[], running = false) => {
  const { items } = deriveView(events, running);
  const word = (index: number) => {
    const item = items[index]!;
    return item.kind === "coordinator" ? item.text.slice(0, 10) : item.kind === "step" ? item.step.call.id : item.kind;
  };
  return blocksOf(items, running).map((block: Block) => (block.kind === "item" ? word(block.index) : `[${block.indexes.map(word).join(" ")}]${block.live ? "…" : ""}`));
};
const steps = (events: StoredEvent[]): Step[] => deriveView(events, true).items.flatMap((item) => (item.kind === "step" ? [item.step] : []));
const show = (events: StoredEvent[], live = false) => render(<WorkRows rows={rowsOf(steps(events))} live={live} />);
const names = () => screen.getAllByRole("region").map((each) => each.getAttribute("aria-label"));

describe("blocksOf", () => {
  it("folds the steps and the remarks between them, and leaves the answer below", () => {
    const turn = [stored({ type: "user", text: "go" }), say("Looking."), start("a", "read_file"), end("a"), say("Now b."), start("b", "read_file"), end("b"), say("The answer")];
    expect(shape(turn)).toEqual(["user", "[Looking. a Now b. b]", "The answer"]);
    expect(shape(turn.slice(0, 5), true)).toEqual(["user", "[Looking. a]…", "Now b."]);
    // Cut off before an answer: the last thing said is what there is to read.
    expect(shape(turn.slice(0, 7))).toEqual(["user", "[Looking. a b]", "Now b."]);
    expect(shape([turn[0]!, turn[2]!])).toEqual(["user", "[a]"]);
  });

  it("counts from the first thing folded to the end of the last step", () => {
    seq = 0;
    const { items } = deriveView([say("Looking."), start("a", "x"), end("a", { durationMs: 9000 }), say("Done")], false);
    expect(blocksOf(items, false)[0]).toMatchObject({ took: 10_000 });
  });

  it("never folds a long text or what needs a place of its own", () => {
    const long = `Long ${"x".repeat(700)}`;
    expect(shape([say(long), start("a", "x"), end("a"), say("ok"), stored({ type: "plan", planId: "p", tasks: [] }), start("b", "x"), end("b"), say("bye")])).toEqual([long.slice(0, 10), "[a]", "ok", "plan", "[b]", "bye"]);
  });

  it("puts answers in the step they are about, and folds the ones threads asked for", () => {
    const thread = stored({ type: "thread-start", title: "T", brief: "b" }, "t");
    const asked = (id: string) => [ask(id, "edit_file", "p", "t"), answer(id, "once", "t")];
    expect(shape([start("a", "mcp__linear__find"), ask("1", "mcp", "linear · find"), answer("1", "turn"), end("a"), say("ok")])).toEqual(["[a]", "ok"]);
    expect(shape([thread, ...asked("1"), ...asked("2"), say("ok"), ...asked("3")])).toEqual(["[approval approval]", "ok", "approval"]);
    // One that still waits stays where it can be answered.
    expect(shape([thread, start("a", "x"), end("a"), ask("4", "edit_file", "p", "t")], true)).toEqual(["[a]", "approval"]);
  });

  it("keeps the work open while the turn runs, though its files or a question stand after it", () => {
    const changed = stored({ type: "changed", checkpoint: 1, path: "a.ts" });
    expect(shape([start("a", "write_file"), end("a"), changed], true)).toEqual(["[a]…", "changes"]);
    expect(shape([start("a", "write_file"), end("a"), changed])).toEqual(["[a]", "changes"]);
    const thread = stored({ type: "thread-start", title: "T", brief: "b" }, "t");
    expect(shape([thread, start("a", "run_command"), ask("1", "run_command"), ask("2", "edit_file", "p", "t")], true)).toEqual(["[a]…", "approval"]);
  });

  it("finds the step an approval is about among those that run", () => {
    const [one, two, three] = steps([start("a", "mcp__my_server__get_all"), start("b", "run_command"), start("c", "other"), ask("1", "mcp", "my server · get.all"), ask("2", "run_command"), ask("3", "agent"), end("c"), end("b"), end("a")]);
    expect([one, two, three].map((step) => step!.approvals.map((each) => each.approvalId))).toEqual([["1"], ["2"], ["3"]]);
  });
});

describe("mcpCall", () => {
  it("knows a call by Tandem's name and by the ones older chats hold", () => {
    for (const name of ["mcp__linear__get_issue", "mcp__tandem__linear__get_issue", "tandem: linear__get_issue", "tandem/linear__get_issue"]) expect(mcpCall(name)).toEqual({ server: "linear", tool: "get_issue" });
    expect(mcpCall("mcp__tandem__look")).toEqual({ server: "tandem", tool: "look" });
    for (const name of ["read_file", "tandem: remember", "Read a__b"]) expect(mcpCall(name)).toBeNull();
  });
});

describe("WorkRows", () => {
  it("says what each step did in words, for Tandem's tools and an outside agent's own", () => {
    show([
      start("1", "mcp__google_drive__listRecentFiles", { limit: 5, all: true, name: "  a\n b " }), end("1"),
      start("2", "mcp__acme-mcp__x", {}), end("2"),
      start("3", "list_directory", { path: "src/" }), end("3"),
      start("4", "search_files", { query: "restore" }), end("4"),
      start("5", "Grep restore", {}, "search"), end("5"),
      start("6", "`pnpm test`", {}, "execute"), end("6"),
      start("7", "Terminal", {}), end("7", { kind: "execute", input: { command: "ls" } }),
      start("8", "Fetch example.com", {}, "fetch"), end("8", { isError: true }),
      start("9", "Read src/a.ts", {}, "read"), end("9"),
      start("10", "write_file", { path: "/w/b.ts" }), end("10", { isError: true }),
      start("11", "remember", { text: "x" }), end("11"),
      start("12", "Update the plan", {}, "think"), end("12"),
      start("13", "mcp______", {}), end("13"),
      start("14", "mcp__google__ask", {}), end("14"),
    ]);
    expect(names()).toEqual([
      "Google Drive List recent files 5, a b", "Acme MCP X", "Listed src/", "Searched 2 calls", "Command pnpm test", "Command ls", "Fetch example.com",
      "Read src/a.ts", "Write b.ts", "Remember x", "Update the plan", "_ _", "Google Ask",
    ]);
    // Only a service whose mark is known has one.
    expect(screen.getAllByRole("region")[0]!.closest("li")!.querySelector("path")!.getAttribute("fill")).toBe("var(--color-brand-google-drive)");
    expect(screen.getAllByRole("region").at(-1)!.closest("li")!.querySelector("[fill^=var]")).toBeNull();
  });

  it("folds the same tool used again and again into one row, but not what failed", async () => {
    const me = userEvent.setup();
    const get = (id: string, over = {}) => [start(id, "mcp__linear__get_issue", { id: `TAN-${id}` }), end(id, over)];
    show([...get("1"), ...get("2"), ...get("3"), ...get("4"), ...get("5", { isError: true, output: "gone" }), ...get("6"), start("7", "read_file", { path: "a/x.ts" }), end("7"), start("8", "read_file", { path: "b/y.ts" }), end("8"), start("9", "mcp__linear__me"), end("9"), start("10", "mcp__linear__me"), end("10")]);
    expect(names()).toEqual(["Linear Get issue 4 calls", "Linear Get issue TAN-5", "Linear Get issue TAN-6", "Read 2 calls", "Linear Me 2 calls"]);
    expect(screen.getByText("TAN-1, TAN-2 and 2 more")).toBeTruthy();
    expect(screen.getByText("x.ts, y.ts")).toBeTruthy();
    expect(screen.getByText("4 calls · 0.4s")).toBeTruthy();
    const all = screen.getByRole("region", { name: "Linear Get issue 4 calls" });
    await me.click(within(all).getByRole("button"));
    expect(within(all).getAllByRole("region")).toHaveLength(4);
    await me.click(within(all).getAllByRole("button")[1]!);
    expect(within(all).getByText("Sent")).toBeTruthy();
    const mine = screen.getByRole("region", { name: "Linear Me 2 calls" });
    await me.click(within(mine).getByRole("button"));
    expect(within(mine).getAllByText("Me")).toHaveLength(3);
  });

  it("shows what was sent and what came back, with JSON on its own lines, and copies it", async () => {
    const me = userEvent.setup();
    const copy = vi.fn(async () => {});
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(copy);
    show([start("1", "mcp__linear__find", { q: "a", deep: { b: [1] }, gone: undefined }), end("1", { output: '{"n":1}', durationMs: 65_000 }), start("2", "Write it", {}, "edit"), end("2", { files: [{ path: "/w/a.ts", access: "write" }] })]);
    const call = within(screen.getByRole("region", { name: "Linear Find a" }));
    expect(call.getByText("1m")).toBeTruthy();
    await me.click(call.getByRole("button"));
    expect(call.getByText('{"b":[1]}')).toBeTruthy();
    expect(call.getByText('"n": 1')).toBeTruthy();
    await me.click(call.getByRole("button", { name: "Copy output" }));
    expect(copy).toHaveBeenCalledWith('{\n  "n": 1\n}');
    const edit = within(screen.getByRole("region", { name: "Edited a.ts" }));
    await me.click(edit.getByRole("button"));
    expect(edit.getByText("/w/a.ts")).toBeTruthy();
  });

  it("tells a step that runs, waits, was denied or was cut off", async () => {
    vi.useFakeTimers({ now: 500_000 });
    seq = 495;
    const events = [start("1", "run_command", { argv: ["a"] }), ask("w", "run_command"), start("2", "mcp__linear__drop"), ask("d", "mcp", "linear · drop"), answer("d", "deny"), end("2", { isError: true, output: "no" }), start("3", "read_file", { path: "z" })];
    seq = 0;
    const { rerender } = show(events, true);
    const [waiting, denied, running] = screen.getAllByRole("region").map((each) => within(each));
    expect(waiting!.getByRole("img", { name: "Needs you" })).toBeTruthy();
    // Where the question cannot be answered, it says where it can.
    expect(waiting!.getByText("Waiting for your answer in the chat.")).toBeTruthy();
    expect(denied!.getAllByText("Denied")).toHaveLength(1);
    expect(running!.getByText("0s")).toBeTruthy();
    act(() => vi.advanceTimersByTime(5000));
    expect(running!.getByText("3s")).toBeTruthy();
    act(() => denied!.getByRole("button").click());
    expect(denied!.getAllByText("Denied")).toHaveLength(2);
    rerender(<WorkRows rows={rowsOf(steps(events))} live={false} />);
    expect(screen.getAllByRole("img", { name: "Interrupted" })).toHaveLength(2);
  });

  it("asks again within a step that was already answered once", () => {
    const events = [start("1", "x"), ask("a", "x"), answer("a", "once"), ask("b", "x")];
    render(<WorkRows rows={rowsOf(steps(events))} live ask={(approval) => <p>{approval.approvalId}</p>} />);
    expect(screen.getAllByText(/^[ab]$/).map((each) => each.textContent)).toEqual(["b", "a"]);
  });
});

describe("Work", () => {
  it("says how long it took, in how many steps, with the marks of who was used", async () => {
    const me = userEvent.setup();
    const calls = steps([start("1", "read_file"), end("1"), start("2", "edit_file"), end("2"), start("3", "run_command"), end("3"), start("4", "mcp__acme__a"), end("4"), start("5", "mcp__linear__a"), end("5")]);
    const rows = rowsOf([{ kind: "note", key: 1, text: "First." }, ...calls]);
    const { rerender, container } = render(<Work rows={rows} took={48_200} live={false} />);
    const line = screen.getByRole("button");
    expect(line.textContent).toBe("Worked for 48 seconds5 steps");
    // Services first, then what changed something; four at most.
    expect(container.querySelectorAll("button > span:first-child > span")).toHaveLength(4);
    expect(screen.queryByText("First.")).toBeNull();
    await me.click(line);
    expect(screen.getByText("First.")).toBeTruthy();
    for (const [took, words] of [[0, "1 second"], [61_000, "1 minute"], [7_200_000, "2 hours"]] as const) {
      rerender(<Work rows={rowsOf(calls.slice(0, 1))} took={took} live={false} />);
      expect(screen.getAllByRole("button")[0]!.textContent).toBe(`Worked for ${words}1 step`);
    }
  });
});
