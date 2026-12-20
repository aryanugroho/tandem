import type { AddResult, BackgroundJob, SteerResult } from "@tandem/agent";
import type { ThreadTask } from "@tandem/core";
import { describe, expect, it, vi } from "vitest";
import { createBackground } from "../src/background.ts";

/** A job the test ends by hand. `begin` is told when it starts. */
function job(title: string, edits = false) {
  const control = { finish: (_report: string) => {}, fail: (_error: unknown) => {}, signal: null as AbortSignal | null, started: 0, added: [] as ThreadTask[], answer: "added" as AddResult, steered: [] as string[], steerAnswer: "queued" as SteerResult, paused: [] as boolean[], pauseAnswer: "ok" as "ok" | "closed" | "unsupported", kinds: [] as (string | undefined)[] };
  const run: BackgroundJob["run"] = (signal, thread) => {
    control.started++;
    control.signal = signal;
    thread(`${title}-1`);
    return new Promise<string>((resolve, reject) => {
      control.finish = resolve;
      control.fail = reject;
      signal.addEventListener("abort", () => resolve(`## ${title} (cancelled)`));
    });
  };
  const add: BackgroundJob["add"] = (task) => (control.added.push(task), control.answer);
  const steer: BackgroundJob["steer"] = (text, kind) => (control.steered.push(text), control.kinds.push(kind), control.steerAnswer);
  const pause: BackgroundJob["pause"] = (on) => (control.paused.push(on), control.pauseAnswer);
  return { control, job: { title, edits, run, add, steer, pause, status: () => `${title} at task 1` } satisfies BackgroundJob };
}

function setup(slots = 2) {
  const ended = vi.fn();
  const idle = vi.fn();
  const background = createBackground({ slots: () => slots, ended, idle });
  return { background, ended, idle };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("background threads", () => {
  it("runs as many as there are places, starts a waiting one when a place is free, and hands the reports on once", async () => {
    const { background, ended, idle } = setup(2);
    const [a, b, c] = [job("a"), job("b"), job("c")];
    background.start("s1", "plan", [a.job, b.job, c.job]);
    expect([a, b, c].map((each) => each.control.started)).toEqual([1, 1, 0]);
    expect(background.working("s1")).toBe(true);
    expect(background.working("other")).toBe(false);
    expect(background.state("s1")).toEqual({
      running: [{ planId: "plan", index: 0, title: "a", threads: ["a-1"] }, { planId: "plan", index: 1, title: "b", threads: ["b-1"] }],
      waiting: [{ planId: "plan", index: 2, title: "c" }],
      slots: 2,
    });
    b.control.finish("report b");
    await tick();
    expect(c.control.started).toBe(1);
    expect(ended).not.toHaveBeenCalled();
    c.control.finish("report c");
    a.control.finish("report a");
    await tick();
    // In the order of the plan, not of ending; and the conversation is told it has no thread left before it hears the reports.
    expect(ended).toHaveBeenCalledOnce();
    expect(ended).toHaveBeenCalledWith("s1", "plan", "report a\n\nreport b\n\nreport c");
    expect(idle).toHaveBeenCalledWith("s1");
    expect(idle.mock.invocationCallOrder[0]).toBeLessThan(ended.mock.invocationCallOrder[0]!);
    expect(background.working("s1")).toBe(false);
  });

  it("turns a job that throws into a failed report, without the secrets in it", async () => {
    const { background, ended } = setup();
    const a = job("a");
    const b = job("b");
    background.start("s1", "plan", [a.job, b.job]);
    a.control.fail(new Error(`boom sk-${"a".repeat(30)}`));
    b.control.fail("plain text");
    await tick();
    const reports = ended.mock.calls[0]![2] as string;
    expect(reports).toContain("## a (failed)\nboom ");
    expect(reports).not.toContain("a".repeat(30));
    expect(reports).toContain("## b (failed)\nplain text");
  });

  it("runs the threads of a plan with a writer one at a time, and only one writer in a conversation", async () => {
    const { background } = setup(3);
    const [read, write] = [job("read"), job("write", true)];
    background.start("s1", "p1", [read.job, write.job]);
    expect([read.control.started, write.control.started]).toEqual([1, 0]);
    read.control.finish("r");
    await tick();
    expect(write.control.started).toBe(1);

    // Another plan: its reader may run beside the writer, a second writer waits.
    const [other, second] = [job("other"), job("second", true)];
    background.start("s1", "p2", [second.job, other.job]);
    expect([second.control.started, other.control.started]).toEqual([0, 1]);
    write.control.finish("w");
    await tick();
    // The writer of the first plan is done, but the second plan's own reader still runs, and its threads go one at a time.
    expect(second.control.started).toBe(0);
    other.control.finish("o");
    await tick();
    expect(second.control.started).toBe(1);
  });

  it("hands the user's words to the thread as one more task", async () => {
    const { background } = setup();
    const [reader, writer] = [job("reader"), job("writer", true)];
    background.start("s1", "plan", [reader.job]);
    background.start("s1", "writes", [writer.job]);
    expect(background.addTask("reader-1", "Check the tests too\nand the docs")).toBe("added");
    expect(background.addTask("writer-1", "\u200bFix it\u0007")).toBe("added");
    // Its title is the first line without what cannot be seen; a writing thread gets a writing task.
    expect(reader.control.added).toEqual([{ title: "Check the tests too", brief: "Check the tests too\nand the docs" }]);
    expect(writer.control.added).toEqual([{ title: "Fix it", brief: "\u200bFix it\u0007", edits: true }]);
    expect(background.addTask("reader-1", "x".repeat(200) + "\n")).toBe("added");
    expect(reader.control.added[1]!.title).toHaveLength(80);
    expect(background.addTask("reader-1", "\u200b")).toBe("added");
    expect(reader.control.added[2]!.title).toBe("More work");
    reader.control.answer = "full";
    expect(background.addTask("reader-1", "more")).toBe("full");
    expect(background.addTask("nobody", "more")).toBe("none");
  });

  it("passes the coordinator's words to the running thread with that title, and to none other", async () => {
    const { background } = setup(1);
    const [a, b] = [job("Restore safety"), job("Waiting one")];
    background.start("s1", "plan", [a.job, b.job]);
    expect(background.steer("s1", "restore SAFETY", "skip Windows")).toBe("queued");
    expect(a.control.steered).toEqual(["skip Windows"]);
    a.control.steerAnswer = "full";
    expect(background.steer("s1", "Restore safety", "more")).toBe("full");
    // A thread that waits for a place has nothing to take it, and another conversation's threads are not reachable.
    expect(background.steer("s1", "Waiting one", "x")).toBe("none");
    expect(background.steer("s2", "Restore safety", "x")).toBe("none");
    expect(background.steer("s1", "nobody", "x")).toBe("none");
    // A finding keeps its kind on the way to the thread.
    a.control.steerAnswer = "queued";
    background.steer("s1", "Restore safety", "found", "finding");
    expect(a.control.kinds.at(-1)).toBe("finding");
  });

  it("does not guess between two running threads with one title", async () => {
    const { background } = setup(2);
    const [a, b] = [job("Same title"), job("same TITLE")];
    background.start("s1", "plan", [a.job, b.job]);
    expect(background.steer("s1", "same title", "x")).toBe("ambiguous");
    expect([a.control.steered, b.control.steered]).toEqual([[], []]);
  });

  it("pauses and resumes the running thread by its id, and reports what the running ones are doing", async () => {
    const { background } = setup(1);
    const [a, b] = [job("Restore safety"), job("Waiting one")];
    background.start("s1", "plan", [a.job, b.job]);
    expect(background.pause("Restore safety-1", true)).toBe("ok");
    expect(background.pause("Restore safety-1", false)).toBe("ok");
    expect(a.control.paused).toEqual([true, false]);
    a.control.pauseAnswer = "closed";
    expect(background.pause("Restore safety-1", true)).toBe("none");
    expect(background.pause("nobody", true)).toBe("none");
    a.control.pauseAnswer = "unsupported";
    expect(background.pause("Restore safety-1", true)).toBe("unsupported");
    // Only a thread that runs says what it does; the one that waits has nothing to say.
    expect(background.report("s1")).toEqual([{ title: "Restore safety", status: "Restore safety at task 1" }]);
    expect(background.report("s2")).toEqual([]);
  });

  it("hands nothing to a thread that was handed over to another", async () => {
    const { background } = setup();
    const added: ThreadTask[] = [];
    const moved: BackgroundJob = {
      title: "moved",
      edits: false,
      add: (task) => (added.push(task), "added"),
      steer: () => "closed",
      pause: () => "closed",
      status: () => "moved",
      run: async (_signal, thread) => (thread("first"), thread("second"), "report"),
    };
    background.start("s1", "plan", [moved]);
    expect(background.addTask("first", "more")).toBe("none");
    expect(background.pause("first", true)).toBe("none");
    expect(background.pause("second", true)).toBe("none");
    expect(background.addTask("second", "more")).toBe("added");
    expect(added).toHaveLength(1);
  });

  it("leaves an ended thread alone when its conversation is cancelled", async () => {
    const { background, ended } = setup(2);
    const [a, b] = [job("a"), job("b")];
    background.start("s1", "plan", [a.job, b.job]);
    a.control.finish("report a");
    await tick();
    background.cancel("s1");
    expect(b.control.signal!.aborted).toBe(true);
    await tick();
    expect(ended).not.toHaveBeenCalled();
  });

  it("stops one thread and leaves the rest, which take its place", async () => {
    const { background, ended } = setup(1);
    const [a, b] = [job("a"), job("b")];
    background.start("s1", "plan", [a.job, b.job]);
    expect(background.stopThread("nobody")).toBe(false);
    expect(background.stopThread("a-1")).toBe(true);
    await tick();
    expect(a.control.signal!.aborted).toBe(true);
    expect(b.control.started).toBe(1);
    expect(b.control.signal!.aborted).toBe(false);
    b.control.finish("report b");
    await tick();
    expect(ended).toHaveBeenCalledWith("s1", "plan", "## a (cancelled)\n\nreport b");
    // Its id is forgotten once it ends.
    expect(background.stopThread("a-1")).toBe(false);
  });

  it("starts a waiting thread now even when every place is taken, but not a second writer", async () => {
    const { background } = setup(1);
    const [a, b, w1, w2] = [job("a"), job("b"), job("w1", true), job("w2", true)];
    background.start("s1", "p1", [a.job, b.job]);
    expect(background.startNow("other", "p1", 1)).toBe("none");
    expect(background.startNow("s1", "nope", 0)).toBe("none");
    expect(background.startNow("s1", "p1", 0)).toBe("none");
    expect(background.startNow("s1", "p1", 7)).toBe("none");
    expect(background.startNow("s1", "p1", 1)).toBe("started");
    expect(b.control.started).toBe(1);
    expect(background.state("s1").running).toHaveLength(2);

    background.start("s1", "p2", [w1.job]);
    background.start("s1", "p3", [w2.job]);
    expect(background.startNow("s1", "p2", 0)).toBe("started");
    expect(background.startNow("s1", "p3", 0)).toBe("busy");
    expect(w2.control.started).toBe(0);
  });

  it("cancels a conversation: running threads are aborted, waiting ones dropped, and no reports follow", async () => {
    const { background, ended, idle } = setup(1);
    const [a, b] = [job("a"), job("b")];
    const only = job("only");
    background.start("s1", "plan", [a.job, b.job]);
    background.start("s1", "waits", [only.job]);
    background.start("s2", "kept", [job("c").job]);
    background.cancel("s1");
    expect(a.control.signal!.aborted).toBe(true);
    expect(background.state("s1").waiting).toEqual([]);
    expect(background.startNow("s1", "waits", 0)).toBe("none");
    await tick();
    expect(b.control.started).toBe(0);
    expect(only.control.started).toBe(0);
    expect(ended).not.toHaveBeenCalled();
    expect(idle).toHaveBeenCalledWith("s1");
    expect(background.working("s1")).toBe(false);
    expect(background.working("s2")).toBe(true);
    // Cancelling a conversation with nothing running is quiet.
    background.cancel("s1");
  });

  it("stops everything when the daemon stops, and starts nothing after", async () => {
    const { background, ended } = setup(1);
    const [a, b] = [job("a"), job("b")];
    background.start("s1", "plan", [a.job, b.job]);
    await background.stop();
    expect(a.control.signal!.aborted).toBe(true);
    expect(b.control.started).toBe(0);
    const late = job("late");
    background.start("s1", "late", [late.job]);
    expect(late.control.started).toBe(0);
    expect(ended).not.toHaveBeenCalled();
  });
});
