import { randomUUID } from "node:crypto";
import type { AgentEvent, ModelProvider, PlanTask, Tool } from "@tandem/core";
import type { Store } from "@tandem/store";
import { type Folder, type Policy, readTools, wrapUntrusted } from "@tandem/tools";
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
  /** Resolves false when the user rejects; nothing starts then. */
  approvePlan(planId: string, tasks: PlanTask[]): Promise<boolean>;
  emit(threadId: string | null, event: AgentEvent): void;
};

function planTasks(input: unknown): PlanTask[] {
  const tasks = (input as { tasks?: unknown } | null)?.tasks;
  const valid = (task: unknown) => {
    const { title, brief } = (task ?? {}) as Partial<PlanTask>;
    return typeof title === "string" && typeof brief === "string" && title !== "" && brief !== "";
  };
  if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > maxTasksPerPlan || !tasks.every(valid)) {
    throw new Error(`"tasks" must be 1 to ${maxTasksPerPlan} items, each with a title and a brief`);
  }
  return tasks as PlanTask[];
}

function threadTool(options: TurnOptions, policy: Policy, cwd: string, origin: number): Tool {
  const { store, provider, sessionId } = options;

  async function runThread(task: PlanTask, signal: AbortSignal): Promise<string> {
    const thread = store.createThread({ sessionId, originMessage: origin, ...task });
    let status: "completed" | "failed" | "cancelled" = "failed";
    let result = "";
    options.emit(thread.id, { type: "thread-start", ...task });
    const events = runAgent({
      provider,
      system: "You are a read-only research thread. Do the brief and report what you found, with file references.",
      messages: [{ role: "user", text: task.brief }],
      // Threads get no thread tool, so they cannot delegate further.
      tools: readTools("researcher", policy, cwd),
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
    description: "Run read-only research threads in parallel and get their reports.",
    parameters: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          minItems: 1,
          maxItems: maxTasksPerPlan,
          items: {
            type: "object",
            properties: { title: { type: "string" }, brief: { type: "string" } },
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
      const approved = await options.approvePlan(planId, tasks);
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
      await Promise.all(Array.from({ length: maxConcurrentThreads }, worker));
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
  const policy: Policy = { folders, rules: [], allowedHosts: [], denied: options.denied ?? [] };
  const cwd = policy.folders[0]!.path;

  const origin = store.addMessage(sessionId, { role: "user", text: options.text });
  const messages = store.messages(sessionId);
  let saved = messages.length;
  const persist = () => {
    for (; saved < messages.length; saved++) store.addMessage(sessionId, messages[saved]!);
  };

  emit(null, { type: "user", text: options.text });
  const { system, files } = buildContext(policy);
  emit(null, { type: "context", files });
  const events = runAgent({
    provider: options.provider,
    system,
    messages,
    tools: [...readTools("coordinator", policy, cwd), threadTool(options, policy, cwd, origin)],
    signal: options.signal,
  });
  for await (const event of events) {
    persist();
    emit(null, event);
  }
  persist();
}
