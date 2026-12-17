import { randomUUID } from "node:crypto";
import path from "node:path";
import type { AgentEvent, Answer, ModelProvider, PlanTask, Tool } from "@tandem/core";
import type { Store } from "@tandem/store";
import {
  type ApprovalRequest,
  commandTool,
  type Folder,
  type Policy,
  readTools,
  type Role,
  wrapUntrusted,
  writeTools,
} from "@tandem/tools";
import { history } from "./compact.ts";
import { buildContext } from "./context.ts";
import { runAgent } from "./loop.ts";

export const maxTasksPerPlan = 5;
export const maxConcurrentThreads = 3;

export type TurnOptions = {
  store: Store;
  provider: ModelProvider;
  storageRoot: string;
  /** Folders no agent may touch, such as the daemon's data directory. */
  denied?: string[];
  sessionId: string;
  text: string;
  signal: AbortSignal;
  /** Overrides how long history may grow before it is summarized. */
  compactAfter?: number;
  /** Waits for the user's answer to a plan or an action. `deny` is also the answer after a cancel. */
  approve(id: string): Promise<Answer>;
  emit(threadId: string | null, event: AgentEvent): void;
};

function planTasks(input: unknown): PlanTask[] {
  const tasks = (input as { tasks?: unknown } | null)?.tasks;
  const valid = (task: unknown) => {
    const { title, brief, edits = false } = (task ?? {}) as Partial<PlanTask>;
    return typeof title === "string" && typeof brief === "string" && title !== "" && brief !== "" && typeof edits === "boolean";
  };
  if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > maxTasksPerPlan || !tasks.every(valid)) {
    throw new Error(`"tasks" must be 1 to ${maxTasksPerPlan} items, each with a title and a brief`);
  }
  return tasks as PlanTask[];
}

/** The tools of one agent. `checkpoint` is the user message that all its file changes belong to. */
type FileTools = (role: Role, threadId: string | null) => Tool[];

function fileTools(options: TurnOptions, policy: Policy, cwd: string, checkpoint: number, projectId: string | null): FileTools {
  const { store } = options;
  const writable = () => policy.folders.filter((folder) => folder.access === "rw").map((folder) => folder.path);
  // What the user allowed for the rest of this run: a file, or one exact command with its network access.
  // A command approval lasts only until something changes, since the same command then runs other code.
  const files = new Set<string>();
  const commands = new Set<string>();
  return (role, threadId) => {
    async function approve(request: ApprovalRequest) {
      const command = request.tool === "run_command";
      const allowed = command ? commands : files;
      const key = command ? JSON.stringify([request.path, request.preview]) : request.path;
      if (allowed.has(key)) return true;
      const approvalId = randomUUID();
      const { argv } = request;
      const ruled = argv && projectId && store.rules().some((rule) => rule.projectId === projectId && JSON.stringify(rule.argv) === JSON.stringify(argv));
      const reason = ruled ? "files changed since you allowed it for good" : request.reason;
      options.emit(threadId, { type: "approval", approvalId, ...request, reason });
      const answer = await options.approve(approvalId);
      let revision: number | undefined;
      if (command && answer !== "deny") {
        // Run without a rule, so it may change what a rule covers. Its own rule is what was just approved.
        store.touch(writable());
        if (argv && projectId) store.renewRule(projectId, argv);
        if (projectId) revision = store.revision(projectId);
      }
      options.emit(threadId, { type: "approval-answer", approvalId, answer, ...(revision === undefined ? {} : { revision }) });
      if (answer === "deny") return false;
      // Any other command may have changed what an earlier one runs.
      if (command) commands.clear();
      if (answer === "turn") allowed.add(key);
      return true;
    }
    return [
      ...readTools(role, policy, cwd),
      ...writeTools(role, policy, cwd, {
        approve,
        record(change) {
          store.touch([change.path]);
          const seq = options.store.addChange(options.sessionId, checkpoint, change);
          return (written) => {
            commands.clear();
            if (written) options.emit(threadId, { type: "changed", checkpoint, path: change.path });
            else options.store.removeChange(seq);
          };
        },
      }),
      commandTool(role, policy, cwd, { approve, used: (argv) => projectId && store.ruleUsed(projectId, argv) }),
    ];
  };
}

function threadTool(options: TurnOptions, policy: Policy, tools: FileTools, origin: number): Tool {
  const { store, provider, sessionId } = options;

  async function runThread(task: PlanTask, signal: AbortSignal): Promise<string> {
    const thread = store.createThread({ sessionId, originMessage: origin, ...task });
    let status: "completed" | "failed" | "cancelled" = "failed";
    let result = "";
    options.emit(thread.id, { type: "thread-start", ...task });
    const events = runAgent({
      provider,
      system: task.edits
        ? "You are a thread that may change files. Do the brief, change no more than it asks, and report what you changed."
        : "You are a read-only research thread. Do the brief and report what you found, with file references.",
      messages: [{ role: "user", text: task.brief }],
      // Threads get no thread tool, so they cannot delegate further.
      tools: task.edits ? tools("executor", thread.id) : readTools("researcher", policy, policy.folders[0]!.path),
      signal,
    });
    for await (const event of events) {
      options.emit(thread.id, event);
      if (event.type === "done") [status, result] = ["completed", event.text];
      if (event.type === "failed") result = event.reason;
      if (event.type === "cancelled") status = "cancelled";
    }
    store.finishThread(thread.id, status, result);
    options.emit(thread.id, { type: "thread-end", status });
    return `## ${task.title} (${status})\n${wrapUntrusted(`thread ${task.title}`, result)}`;
  }

  return {
    name: "start_threads",
    description: "Run threads and get their reports. Set edits on a thread that has to change files.",
    parameters: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          minItems: 1,
          maxItems: maxTasksPerPlan,
          items: {
            type: "object",
            properties: { title: { type: "string" }, brief: { type: "string" }, edits: { type: "boolean" } },
            required: ["title", "brief"],
          },
        },
      },
      required: ["tasks"],
    },
    async run(input, signal) {
      const tasks = planTasks(input);
      const planId = randomUUID();
      options.emit(null, { type: "plan", planId, tasks });
      const approved = (await options.approve(planId)) !== "deny";
      options.emit(null, { type: "plan-answer", planId, approved });
      if (!approved) return "The user rejected the plan. Nothing was started.";
      signal.throwIfAborted();
      const reports: string[] = [];
      let next = 0;
      const worker = async () => {
        while (next < tasks.length && !signal.aborted) {
          const index = next++;
          reports[index] = await runThread(tasks[index]!, signal);
        }
      };
      // shortcut: threads that edit run one at a time so they cannot clash; worktrees will let them run together.
      const workers = tasks.some((task) => task.edits) ? 1 : maxConcurrentThreads;
      await Promise.all(Array.from({ length: workers }, worker));
      return reports.join("\n\n");
    },
  };
}

/** One user message handled by the project's coordinator, or the chat coordinator without a project. */
export async function runTurn(options: TurnOptions): Promise<void> {
  const { store, sessionId, emit } = options;
  const session = store.session(sessionId);
  if (!session) throw new Error("unknown session");
  const project = session.projectId ? store.project(session.projectId)! : undefined;
  // The storage folder is part of every project and chat.
  const storage: Folder = { path: options.storageRoot, access: "rw", trusted: true };
  const folders = [...(project?.folders ?? []), storage];
  // Memory is read by every later conversation and thread, so saving to it is the user's call.
  // shortcut: this covers all of projects/, artifacts too; narrow it when artifacts are written there.
  const guarded = ["memory", "projects"].map((name) => path.join(options.storageRoot, name));
  const projectId = project?.id ?? null;
  const policy: Policy = {
    folders,
    // Read at each use: a write during this turn makes a saved rule ask again.
    get rules() {
      return store.rules().filter((rule) => rule.projectId === projectId && !rule.stale);
    },
    allowedHosts: [],
    denied: options.denied ?? [],
    guarded,
  };
  const cwd = policy.folders[0]!.path;

  const origin = store.addMessage(sessionId, { role: "user", text: options.text });
  emit(null, { type: "user", text: options.text });
  const { messages, compacted } = await history({
    store,
    provider: options.provider,
    sessionId,
    signal: options.signal,
    ...(options.compactAfter === undefined ? {} : { limit: options.compactAfter }),
  });
  if (compacted) emit(null, { type: "compacted", ...compacted });
  let saved = messages.length;
  const persist = () => {
    for (; saved < messages.length; saved++) store.addMessage(sessionId, messages[saved]!);
  };

  const { system, files } = buildContext(policy);
  emit(null, { type: "context", files });
  const tools = fileTools(options, policy, cwd, origin, projectId);
  const events = runAgent({
    provider: options.provider,
    system,
    messages,
    tools: [...tools("coordinator", null), threadTool(options, policy, tools, origin)],
    signal: options.signal,
  });
  for await (const event of events) {
    persist();
    emit(null, event);
  }
  persist();
}
