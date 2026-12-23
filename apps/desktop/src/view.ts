import { type Finding, type GoalState, goalsOf, type PlanCard } from "@tandem/core";
import type { Attachment, TaskStatus, ThreadWorktree, AgentEvent, FileTouch, Answer, HatName, MediaSet, PlanTask, ToolCall, Variant } from "@tandem/core";
import type { StoredEvent } from "@tandem/store";

export type ThreadState = "running" | "completed" | "failed" | "cancelled" | "interrupted" | "held" | "moved";
/** `approvals` are what the user was asked about this step, while it ran. `kind` is what an outside agent says it does. */
export type Step = { call: ToolCall; at: number; done: boolean; isError: boolean; durationMs: number; approvals: ApprovalItem[]; output?: string; files?: FileTouch[]; kind?: string };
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
  edits: boolean;
  /** The thread's own tasks, when it has more than its one brief. */
  tasks?: TaskView[];
  /** Its own checkout, until the user removes it. */
  worktree?: ThreadWorktree;
  /** The outside agent it runs on, when not the native loop. */
  runtime?: string;
  /** The model it was routed to. */
  model?: string;
  /** Who it took over from. */
  from?: string;
  /** Why a writing thread works in the project folder itself. */
  inPlace?: string;
  /** The commit made of its changes, or why there is none. */
  commit?: string;
  uncommitted?: string;
  /** Set once the checkout is gone. */
  removed?: { branch: string; branchKept: boolean };
  /** Waiting for the user to answer an approval or a question. */
  needsYou: boolean;
  /** Set while the user's pause is pending (`requested`) or in force (`paused`). */
  pause?: "requested" | "paused";
  /** What it asked the coordinator and the notes it left, in order. */
  talk: (AskItem | NoteItem | SteerItem)[];
  context?: ContextUse;
};
/** A thread's question to the coordinator. It may reach the user when the coordinator cannot answer. */
export type AskItem = { kind: "ask"; seq: number; at: number; threadId: string; askId: string; question: string; escalated: boolean; answer: string | null; source: "coordinator" | "you" | "none" | null };
export type NoteItem = { kind: "note"; seq: number; at: number; threadId: string; text: string };
/** What the coordinator passed to a running thread. `landed` once the thread took it in. */
export type SteerItem = { kind: "steer"; seq: number; at: number; threadId: string; steerId: string; text: string; landed: boolean };
/** What one thread found and the coordinator passed to another. */
export type FindingItem = { kind: "finding"; seq: number; at: number; from: string; to: string; text: string };
/** One task of a thread: it waits, runs, or ended. `after` counts from 1. */
export type TaskView = { title: string; brief?: string; edits: boolean; after: number[]; status: "waiting" | "running" | TaskStatus };
export type ApprovalItem = Omit<Extract<AgentEvent, { type: "approval" }>, "type"> & {
  kind: "approval";
  seq: number;
  at: number;
  threadId: string | null;
  answer: Answer | null;
  /** The coordinator's step it is about shows it, so the conversation does not show it again. */
  onStep: boolean;
};
/** The files one message changed. `version` moves whenever they should be read again. */
export type ChangesItem = { kind: "changes"; seq: number; at: number; checkpoint: number; version: number };
export type Item =
  | { kind: "user"; seq: number; at: number; text: string; attachments?: Attachment[] }
  /** `hat` is the job of the watch whose card sent the message before it. */
  | { kind: "coordinator"; seq: number; at: number; text: string; hat?: HatName }
  | { kind: "context"; seq: number; files: string[] }
  | { kind: "step"; seq: number; at: number; step: Step }
  | { kind: "plan"; seq: number; planId: string; tasks: PlanTask[]; approved: boolean | null; threads: string[]; card?: PlanCard }
  | { kind: "finished"; seq: number; at: number; threadId: string }
  | { kind: "reports"; seq: number; at: number }
  | AskItem
  | NoteItem
  | SteerItem
  | FindingItem
  | ApprovalItem
  | ChangesItem
  | ({ kind: "compaction"; seq: number; at: number } & Omit<Extract<AgentEvent, { type: "compacted" }>, "type">)
  | { kind: "notice"; seq: number; text: string }
  | { kind: "quota"; seq: number; agent: string; threadId: string }
  | { kind: "comparison"; seq: number; title: string; variants: Variant[] }
  | { kind: "media"; seq: number; set: MediaSet }
  /** Only one model family is connected: `approved` is the user's yes or no to a check on the same one. */
  | { kind: "verify-ask"; seq: number; verifyId: string; title: string; family: string; approved: boolean | null }
  | { kind: "verify"; seq: number; threadId: string; title: string; agent: string; same: boolean; findings: Finding[] | null }
  /** A thread took over from one that stopped. */
  | { kind: "handoff"; seq: number; from: string; to: string };

/** How full an outside agent last said its context window is. */
export type ContextUse = { agent: string; used: number; size: number };
/** `cost` is null once any part of the conversation ran on a model without a known price. */
export type View = { items: Item[]; threads: Map<string, ThreadView>; tokens: number; cost: number | null; goals: GoalState[]; context?: ContextUse };

/** Everything the chat and the threads panel show, built from the session's event log. */
export function deriveView(events: StoredEvent[], running: boolean): View {
  const items: Item[] = [];
  const threads = new Map<string, ThreadView>();
  let tokens = 0;
  let cost: number | null = 0;
  let originAt = 0;
  let context: ContextUse | undefined;
  let hat: HatName | undefined;
  let plan: Extract<Item, { kind: "plan" }> | undefined;
  const coordinatorSteps: Step[] = [];
  const approvals = new Map<string, ApprovalItem>();
  const asks = new Map<string, AskItem>();
  const steers = new Map<string, SteerItem>();
  // Approvals and questions a thread waits on; it needs the user while any is open.
  const open = new Map<string, number>();
  const waiting = (threadId: string, by: 1 | -1) => {
    const count = (open.get(threadId) ?? 0) + by;
    open.set(threadId, count);
    threads.get(threadId)!.needsYou = count > 0;
  };
  const changes = new Map<number, ChangesItem>();
  // The card comes after everything its message led to, so it is placed when the next message starts.
  const unplaced: ChangesItem[] = [];
  const started = ({ call, kind }: Extract<AgentEvent, { type: "tool-start" }>, at: number): Step => ({ call, at, done: false, isError: false, durationMs: 0, approvals: [], ...(kind ? { kind } : {}) });
  const ended = (steps: Step[], end: Extract<AgentEvent, { type: "tool-end" }>) => {
    // The plan's own call shows as the plan, so it has no step to end.
    const step = steps.find((candidate) => candidate.call.id === end.callId && !candidate.done);
    if (!step) return;
    const { isError, durationMs, output, files, kind, input } = end;
    Object.assign(step, { done: true, isError, durationMs, output, ...(files ? { files } : {}), ...(kind ? { kind } : {}), ...(input === undefined ? {} : { call: { ...step.call, input } }) });
  };

  for (const { seq, at, threadId, event } of events) {
    if (event.type === "usage") {
      tokens += event.inputTokens + event.outputTokens;
      cost = cost === null || event.cost === undefined ? null : cost + event.cost;
    }
    if (event.type === "thread-start") {
      const id = threadId!;
      const { title, brief, edits = false, worktree, inPlace, runtime, model, from, fromThread, tasks } = event;
      const place = { ...(worktree ? { worktree } : {}), ...(inPlace ? { inPlace } : {}), ...(runtime ? { runtime } : {}), ...(model ? { model } : {}), ...(from ? { from } : {}) };
      if (fromThread) {
        threads.get(fromThread)!.status = "moved";
        // Its card has nothing left to offer.
        const card = items.findIndex((item) => item.kind === "quota" && item.threadId === fromThread);
        if (card >= 0) items.splice(card, 1);
      }
      if (from) items.push({ kind: "handoff", seq, from, to: runtime ?? "Tandem's own agent" });
      const fresh = { status: "running" as const, startedAt: at, endedAt: null, report: "", steps: [], needsYou: false, talk: [] };
      const own = tasks?.map((task): TaskView => ({ title: task.title, ...(task.brief ? { brief: task.brief } : {}), edits: task.edits === true, after: task.after ?? [], status: "waiting" }));
      threads.set(id, { id, title, brief, edits, originAt, ...place, ...(own ? { tasks: own } : {}), ...fresh });
      plan?.threads.push(id);
      continue;
    }
    if (event.type === "worktree-removed") {
      const thread = threads.get(threadId!)!;
      thread.removed = { branch: thread.worktree!.branch, branchKept: event.branchKept };
      delete thread.worktree;
      continue;
    }
    if (event.type === "changed" || event.type === "undone" || event.type === "redone") {
      const known = changes.get(event.checkpoint);
      if (known) known.version = seq;
      else {
        const item: ChangesItem = { kind: "changes", seq, at, checkpoint: event.checkpoint, version: seq };
        changes.set(event.checkpoint, item);
        unplaced.push(item);
      }
      continue;
    }
    // Approvals show in the conversation whoever asks.
    if (event.type === "approval") {
      const { type, ...request } = event;
      const step = askedBy(threadId ? threads.get(threadId)!.steps : coordinatorSteps, event);
      const item: ApprovalItem = { ...request, kind: "approval", seq, at, threadId, answer: null, onStep: Boolean(step) && !threadId };
      step?.approvals.push(item);
      approvals.set(item.approvalId, item);
      items.push(item);
      if (threadId) waiting(threadId, 1);
      continue;
    }
    if (event.type === "finding") {
      items.push({ kind: "finding", seq, at, from: event.from, to: event.to, text: event.text });
      continue;
    }
    // Thread events always name their thread.
    if (event.type === "thread-ask") {
      const item: AskItem = { kind: "ask", seq, at, threadId: threadId!, askId: event.askId, question: event.question, escalated: false, answer: null, source: null };
      asks.set(item.askId, item);
      items.push(item);
      threads.get(threadId!)!.talk.push(item);
      continue;
    }
    if (event.type === "thread-escalate") {
      asks.get(event.askId)!.escalated = true;
      waiting(threadId!, 1);
      continue;
    }
    if (event.type === "thread-answer") {
      const ask = asks.get(event.askId)!;
      // Only an escalated question held the thread.
      if (ask.escalated) waiting(threadId!, -1);
      Object.assign(ask, { answer: event.answer, source: event.source });
      continue;
    }
    if (event.type === "thread-pause") {
      const thread = threads.get(threadId!)!;
      if (event.state === "resumed") delete thread.pause;
      else thread.pause = event.state;
      continue;
    }
    if (event.type === "thread-steer") {
      const key = `${threadId}:${event.steerId}`;
      if (steers.has(key)) steers.get(key)!.landed = event.landed;
      else {
        const item: SteerItem = { kind: "steer", seq, at, threadId: threadId!, steerId: event.steerId, text: event.text, landed: event.landed };
        steers.set(key, item);
        items.push(item);
        threads.get(threadId!)!.talk.push(item);
      }
      continue;
    }
    if (event.type === "thread-note") {
      const item: NoteItem = { kind: "note", seq, at, threadId: threadId!, text: event.text };
      items.push(item);
      threads.get(threadId!)!.talk.push(item);
      continue;
    }
    if (event.type === "approval-answer") {
      approvals.get(event.approvalId)!.answer = event.answer;
      if (threadId) waiting(threadId, -1);
      continue;
    }
    if (event.type === "context-use") {
      const { type: _, ...use } = event;
      if (threadId) threads.get(threadId)!.context = use;
      else context = use;
      continue;
    }
    if (threadId) {
      const thread = threads.get(threadId)!;
      if (event.type === "text") thread.report += event.text;
      // A task event for a task the thread does not have is ignored, not a crash.
      if (event.type === "task-added") {
        // A thread of one task is the first of its tasks, and still running it.
        thread.tasks ??= [{ title: thread.title, edits: thread.edits, after: [], status: "running" }];
        thread.tasks.push({ title: event.title, brief: event.brief, edits: event.edits, after: [], status: "waiting" });
      }
      if (event.type === "task-start" || event.type === "task-end") {
        const task = thread.tasks?.[event.n - 1];
        if (task) task.status = event.type === "task-start" ? "running" : event.status;
      }
      if (event.type === "tool-start") thread.steps.push(started(event, at));
      if (event.type === "tool-end") ended(thread.steps, event);
      if (event.type === "failed" && event.quota) items.push({ kind: "quota", seq, agent: event.quota, threadId });
      if (event.type === "thread-end") {
        const { status, commit, uncommitted } = event;
        Object.assign(thread, { status, endedAt: at, ...(commit ? { commit } : {}), ...(uncommitted ? { uncommitted } : {}) });
        items.push({ kind: "finished", seq, at, threadId });
      }
      continue;
    }
    if (event.type === "user") {
      items.push(...unplaced.splice(0));
      originAt = at;
      items.push({ kind: "user", seq, at, text: event.text, ...(event.attachments ? { attachments: event.attachments } : {}) });
      hat = event.hat;
    }
    if (event.type === "reports") items.push({ kind: "reports", seq, at });
    if (event.type === "context" && event.files.length > 0) items.push({ kind: "context", seq, files: event.files });
    if (event.type === "comparison") items.push({ kind: "comparison", seq, title: event.title, variants: event.variants });
    if (event.type === "media") items.push({ kind: "media", seq, set: event.set });
    if (event.type === "verify-ask") items.push({ kind: "verify-ask", seq, verifyId: event.verifyId, title: event.title, family: event.family, approved: null });
    if (event.type === "verify-answer") {
      const asked = items.find((item) => item.kind === "verify-ask" && item.verifyId === event.verifyId);
      if (asked?.kind === "verify-ask") asked.approved = event.approved;
    }
    if (event.type === "verify") items.push({ kind: "verify", seq, threadId: event.threadId, title: event.title, agent: event.agent, same: event.same, findings: event.findings });
    if (event.type === "tool-start" && !["start_threads", "compare"].includes(event.call.name)) {
      const step = started(event, at);
      coordinatorSteps.push(step);
      items.push({ kind: "step", seq, at, step });
    }
    if (event.type === "tool-end") ended(coordinatorSteps, event);
    if (event.type === "text") {
      const last = items.at(-1);
      if (last?.kind === "coordinator") last.text += event.text;
      else items.push({ kind: "coordinator", seq, at, text: event.text, ...(hat ? { hat } : {}) });
    }
    if (event.type === "plan") {
      plan = { kind: "plan", seq, planId: event.planId, tasks: event.tasks, approved: null, threads: [], ...(event.card ? { card: event.card } : {}) };
      items.push(plan);
    }
    if (event.type === "plan-answer") plan!.approved = event.approved;
    if (event.type === "failed") items.push({ kind: "notice", seq, text: event.reason });
    if (event.type === "cancelled") items.push({ kind: "notice", seq, text: "Stopped." });
    if (event.type === "compacted") {
      const { type, ...compaction } = event;
      items.push({ kind: "compaction", seq, at, ...compaction });
    }
  }

  items.push(...unplaced);

  // A thread with no end in a session that is not working was cut off with the daemon.
  if (!running) for (const thread of threads.values()) if (thread.status === "running") thread.status = "interrupted";
  return { items, threads, tokens, cost, goals: goalsOf(events.map((stored) => stored.event)), ...(context ? { context } : {}) };
}

/** What stands in the conversation: one item, or the work of several as one line that opens. */
export type Block = { kind: "item"; index: number } | { kind: "work"; indexes: number[]; live: boolean; took: number };

// Longer than this is an answer, not a remark between two steps, so it is never folded away.
const longestNote = 600;

/**
 * The steps, the remarks between them and the answered approvals of a turn fold into one line. What was said after the last
 * step is the answer and stands below it. Plans, questions, pictures and the like keep their own place, and end a fold.
 */
export function blocksOf(items: Item[], running: boolean): Block[] {
  const blocks: Block[] = [];
  let run: number[] = [];
  const one = (index: number) => blocks.push({ kind: "item", index });
  const flush = (live: boolean) => {
    const indexes = run;
    run = [];
    // A step that waits for an answer stays open, whatever has been said since: its buttons are inside.
    live ||= running && indexes.some((index) => {
      const item = items[index]!;
      return item.kind === "step" && !item.step.done && item.step.approvals.some((approval) => !approval.answer);
    });
    const until = indexes.findLastIndex((index) => items[index]!.kind === "step") + 1;
    if (until === 0) {
      // Answers to what threads asked, one after the other, are one line too.
      const answered = (index: number | undefined) => index !== undefined && items[index]!.kind === "approval";
      for (let at = 0; at < indexes.length; ) {
        let end = at;
        while (answered(indexes[end])) end++;
        if (end - at > 1) blocks.push({ kind: "work", indexes: indexes.slice(at, end), live: false, took: 0 });
        else one(indexes[at]!);
        at = Math.max(end, at + 1);
      }
      return;
    }
    let folded = indexes.slice(0, until);
    let below = indexes.slice(until);
    const said = (index: number) => items[index]!.kind === "coordinator";
    // A turn that ends on a step still has something to say: its last words, whatever came after them.
    if (!live && !below.some(said)) {
      const last = folded.findLast(said);
      if (last !== undefined) {
        folded = folded.filter((index) => index !== last);
        below = [last, ...below];
      }
    }
    const times = folded.map((index) => items[index]! as Extract<Item, { at: number }>);
    const end = Math.max(...times.map((item) => (item.kind === "step" ? item.step.at + item.step.durationMs : item.at)));
    blocks.push({ kind: "work", indexes: folded, live, took: end - times[0]!.at });
    below.forEach(one);
  };
  for (const [index, item] of items.entries()) {
    if (item.kind === "approval" && item.onStep) continue;
    if (item.kind === "step" || (item.kind === "coordinator" && item.text.length <= longestNote) || (item.kind === "approval" && item.answer !== null)) {
      run.push(index);
      continue;
    }
    // The changed files stand at the end while their turn still runs, so they do not close its work.
    flush(running && items.slice(index).every((other) => other.kind === "changes"));
    one(index);
  }
  flush(running);
  return blocks;
}

/** The step an approval is about: one that still runs, and is for that tool when the names say so. */
function askedBy(steps: Step[], { tool, path }: { tool: string; path: string }): Step | undefined {
  const running = steps.filter((step) => !step.done);
  // The name a model calls a tool by has no other characters, and is cut when it is long.
  const plain = path.replace(/[^A-Za-z0-9_-]+/g, "_");
  const named = running.findLast(({ call }) => {
    const mcp = mcpCall(call.name);
    return mcp ? tool === "mcp" && plain.startsWith(`${mcp.server}_${mcp.tool}`) : call.name === tool;
  });
  return named ?? running.at(-1);
}

/** The server and tool of an MCP call, from the name the model used. In older chats an outside agent's own name for it stands there. */
export function mcpCall(name: string) {
  const [, server, tool] = /^(?:mcp__(?:tandem__(?=.+?__))?|tandem(?:: ?|[/.]))(.+?)__(.+)$/.exec(name) ?? [];
  return server ? { server, tool: tool! } : null;
}

/** A path under the home folder, the way people read it. */
export const tilde = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");

/** A command's result as its parts: how it ended, and what it printed, without the wrapper around it. */
export function commandResult(output: string): { status: string; lines: string[] } {
  const [status, ...rest] = output.split("\n");
  // Opening tag, the data notice, the output, closing tag (which a very long result loses).
  const body = rest[0]?.startsWith("<untrusted ") ? rest.slice(2) : rest;
  if (body.at(-1)?.startsWith("</untrusted ")) body.pop();
  while (body.at(-1) === "") body.pop();
  return { status: status!, lines: body };
}

export const clock = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function duration(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)}m`;
}

export const compactCount = (count: number) => (count < 1000 ? String(count) : `${Math.round(count / 1000)}k`);

export const spent = (cost: number | null) => (cost === null ? "cost unknown" : cost < 0.01 ? "<$0.01" : `$${cost.toFixed(2)}`);

/** When something last happened, as a list shows it. */
export function ago(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `${Math.floor(minutes / 60)}h`;
  if (days === 1) return "yesterday";
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export const byteSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

/** Web addresses in a text. One that hides its host behind a name and password is left out. */
export const linksIn = (text: string) => [
  ...new Set(
    (text.match(/https?:\/\/[^\s<>()[\]"'`]+/g) ?? []).flatMap((found) => {
      const link = found.replace(/[.,;:!?]{1,20}$/, "");
      const url = URL.parse(link);
      return url && !url.username && !url.password ? [link] : [];
    }),
  ),
];

/** "src/restore.ts:44" and the like, as an answer names them. Addresses are not files. */
// Bounded: this runs on every draw, over text that may hold a very long run of letters and dots.
export const fileRefs = (text: string) => [...new Set(text.replace(/https?:\/\/\S+/g, " ").match(/[\w@./-]{0,200}\w\.[A-Za-z]{1,8}:\d+\b/g) ?? [])];

export type Source = { kind: "link" | "file"; target: string };

/** The files a step that worked read or wrote, whichever agent ran it. */
function touched(step: Step): FileTouch[] {
  if (!step.done || step.isError) return [];
  if (step.files) return step.files;
  const access = step.call.name === "read_file" ? "read" : /^(write|edit)_file$/.test(step.call.name) ? "write" : undefined;
  const path = (step.call.input as { path?: unknown } | undefined)?.path;
  return access && typeof path === "string" ? [{ path, access }] : [];
}

/** The files an item stands for: its own step's, or those of the thread it says has finished. */
function filesAt(view: View, item: Item): FileTouch[] {
  if (item.kind === "step") return touched(item.step);
  if (item.kind !== "finished") return [];
  const thread = view.threads.get(item.threadId)!;
  const files = thread.steps.flatMap(touched);
  // A thread with its own checkout means the file there, not the one of the same name in the project.
  const own = thread.worktree?.path;
  return own ? files.map((file) => (file.path.startsWith("/") ? file : { ...file, path: `${own}/${file.path}` })) : files;
}

/** What the answer ending at `index` drew on: the files read and the addresses named since the question. */
export function sourcesFor(view: View, index: number): Source[] {
  const files = new Set<string>();
  const links = new Set<string>();
  for (let at = index; at >= 0; at--) {
    const item = view.items[at]!;
    for (const file of filesAt(view, item)) if (file.access === "read") files.add(file.path);
    if (item.kind === "user" || item.kind === "coordinator") linksIn(item.text).forEach((url) => links.add(url));
    if (item.kind === "user") break;
  }
  return [...[...links].map((target): Source => ({ kind: "link", target })), ...[...files].map((target): Source => ({ kind: "file", target }))];
}

/** Whether this answer is the last one before the next question, where its sources are listed. */
export const closesTurn = (items: Item[], index: number) => {
  for (let at = index + 1; at < items.length; at++) {
    const kind = items[at]!.kind;
    if (kind === "coordinator" || kind === "user") return kind === "user";
  }
  return true;
};

const inArtifacts = (file: string) => file.slice(file.lastIndexOf("/artifacts/"));
const real = (file: string) => file.replace(/^\/private\//, "/");

/** Whether what a step wrote is this document. A path from elsewhere that only looks alike is not. */
const writes = (written: string, document: string) =>
  written.startsWith("/") ? real(written) === real(document) : /^(~|\.\.)\//.test(written) && written.endsWith(inArtifacts(document));

/** The documents among `known` that were written at this item, each with which writing of it that was. */
export function writtenAt<Document extends { path: string }>(view: View, index: number, known: Document[]): { document: Document; version: number }[] {
  const written = (item: Item) => filesAt(view, item).filter((file) => file.access === "write");
  const here = written(view.items[index]!);
  const found = known.filter((document) => here.some((file) => writes(file.path, document.path)));
  if (!found.length) return [];
  const before = view.items.slice(0, index + 1).flatMap(written);
  return found.map((document) => ({ document, version: before.filter((file) => writes(file.path, document.path)).length }));
}

/** A file an answer names, matched with one it read: only those can be opened for sure. */
export const readAs = (ref: string, sources: Source[]) => {
  const file = `/${ref.replace(/:\d+$/, "").replace(/^(\.\/)+/, "")}`;
  return sources.find((source) => source.kind === "file" && `/${source.target}`.endsWith(file))?.target;
};
