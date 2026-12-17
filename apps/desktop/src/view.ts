import type { PlanTask, ToolCall } from "@tandem/core";
import type { StoredEvent } from "@tandem/store";

export type ThreadState = "running" | "completed" | "failed" | "cancelled" | "interrupted";
export type Step = { call: ToolCall; done: boolean; isError: boolean; durationMs: number };
export type ThreadView = {
  id: string;
  title: string;
  brief: string;
  status: ThreadState;
  startedAt: number;
  endedAt: number | null;
  /** When the message that led to this thread was sent. */
  originAt: number;
  report: string;
  steps: Step[];
};
export type Item =
  | { kind: "user"; seq: number; at: number; text: string }
  | { kind: "coordinator"; seq: number; at: number; text: string }
  | { kind: "context"; seq: number; files: string[] }
  | { kind: "step"; seq: number; at: number; step: Step }
  | { kind: "plan"; seq: number; planId: string; tasks: PlanTask[]; approved: boolean | null; threads: string[] }
  | { kind: "finished"; seq: number; at: number; threadId: string }
  | { kind: "notice"; seq: number; text: string };

export type View = { items: Item[]; threads: Map<string, ThreadView>; tokens: number };

/** Everything the chat and the threads panel show, built from the session's event log. */
export function deriveView(events: StoredEvent[], running: boolean): View {
  const items: Item[] = [];
  const threads = new Map<string, ThreadView>();
  let tokens = 0;
  let originAt = 0;
  let plan: Extract<Item, { kind: "plan" }> | undefined;
  const coordinatorSteps: Step[] = [];
  const started = (call: ToolCall): Step => ({ call, done: false, isError: false, durationMs: 0 });
  const ended = (steps: Step[], end: { callId: string; isError: boolean; durationMs: number }) => {
    // The plan's own call shows as the plan, so it has no step to end.
    const step = steps.find((candidate) => candidate.call.id === end.callId && !candidate.done);
    if (step) Object.assign(step, { done: true, isError: end.isError, durationMs: end.durationMs });
  };

  for (const { seq, at, threadId, event } of events) {
    if (event.type === "usage") tokens += event.inputTokens + event.outputTokens;
    if (event.type === "thread-start") {
      const id = threadId!;
      const { title, brief } = event;
      threads.set(id, { id, title, brief, originAt, status: "running", startedAt: at, endedAt: null, report: "", steps: [] });
      plan?.threads.push(id);
      continue;
    }
    if (threadId) {
      const thread = threads.get(threadId)!;
      if (event.type === "text") thread.report += event.text;
      if (event.type === "tool-start") thread.steps.push(started(event.call));
      if (event.type === "tool-end") ended(thread.steps, event);
      if (event.type === "thread-end") {
        Object.assign(thread, { status: event.status, endedAt: at });
        items.push({ kind: "finished", seq, at, threadId });
      }
      continue;
    }
    if (event.type === "user") {
      originAt = at;
      items.push({ kind: "user", seq, at, text: event.text });
    }
    if (event.type === "context" && event.files.length > 0) items.push({ kind: "context", seq, files: event.files });
    if (event.type === "tool-start" && event.call.name !== "start_threads") {
      const step = started(event.call);
      coordinatorSteps.push(step);
      items.push({ kind: "step", seq, at, step });
    }
    if (event.type === "tool-end") ended(coordinatorSteps, event);
    if (event.type === "text") {
      const last = items.at(-1);
      if (last?.kind === "coordinator") last.text += event.text;
      else items.push({ kind: "coordinator", seq, at, text: event.text });
    }
    if (event.type === "plan") {
      plan = { kind: "plan", seq, planId: event.planId, tasks: event.tasks, approved: null, threads: [] };
      items.push(plan);
    }
    if (event.type === "plan-answer") plan!.approved = event.approved;
    if (event.type === "failed") items.push({ kind: "notice", seq, text: event.reason });
    if (event.type === "cancelled") items.push({ kind: "notice", seq, text: "Stopped." });
  }

  // A thread with no end in a session that is not working was cut off with the daemon.
  if (!running) for (const thread of threads.values()) if (thread.status === "running") thread.status = "interrupted";
  return { items, threads, tokens };
}

/** A path under the home folder, the way people read it. */
export const tilde = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");

export const clock = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function duration(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)}m`;
}

export const compactCount = (count: number) => (count < 1000 ? String(count) : `${Math.round(count / 1000)}k`);
