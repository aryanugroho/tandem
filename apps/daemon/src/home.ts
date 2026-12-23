import { execFileSync } from "node:child_process";
import type { AgentEvent, Home, ToolCall } from "@tandem/core";
import type { Store } from "@tandem/store";
import { redact } from "@tandem/tools";

type Run = { title: string; step: string; at: number; task?: { n: number; total: number } };
type Asked = { sessionId: string; threadId: string | null; event: Extract<AgentEvent, { type: "approval" | "plan" | "thread-escalate" }>; at: number };

/** The first name of this Mac's account, for the greeting. */
export function firstName(command = "/usr/bin/id"): string {
  try {
    return execFileSync(command, ["-F"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split(/\s+/)[0]!;
  } catch {
    return "";
  }
}

function stepOf(call: ToolCall): string {
  const input = (call.input ?? {}) as Record<string, unknown>;
  const target = [input["path"] ?? input["argv"] ?? input["query"] ?? ""].flat().join(" ");
  return redact(`${call.name.replaceAll("_", " ")} ${target}`).trim().slice(0, 80);
}

// Allowing from Home shows one line, so it must be the whole command, with nothing that can hide part of it.
function commandOf({ argv, command }: { argv?: string[]; command?: string }): string {
  const line = argv ? argv.map((part) => (/^[\w@%+=:,./-]+$/.test(part) ? part : JSON.stringify(part))).join(" ") : (command ?? "");
  const readable = (argv ?? [line]).every((part) => /^[ -~]*$/.test(part));
  return readable && line.length <= 160 && redact(line) === line ? line : "";
}

/** The file as the user knows it: from its project's folder, or else its end, which names it. */
function shortPath(file: string, folders: string[]): string {
  const folder = folders.find((each) => file.startsWith(`${each}/`));
  const shown = redact(folder ? file.slice(folder.length + 1) : file);
  return shown.length > 80 ? `…${shown.slice(-80)}` : shown;
}

function titleOf(event: Asked["event"], folders: string[]): string {
  if (event.type === "thread-escalate") return "asks you a question";
  if (event.type === "plan") return `wants to start ${event.tasks.length} ${event.tasks.length === 1 ? "thread" : "threads"}`;
  if (event.argv || commandOf(event)) return "wants to run a command";
  if (event.tool === "remember") return "wants to remember something";
  // For an MCP call the path names the server and the tool.
  if (event.tool === "mcp") return redact(`wants to call ${event.path}`).slice(0, 100);
  const file = shortPath(event.path, folders);
  if (event.tool === "agent") return `wants your OK for ${file}`;
  if (event.tool === "write_file" || event.tool === "edit_file") return `wants to write ${file}`;
  return redact(`wants to use ${event.tool.replaceAll("_", " ")} on ${file}`);
}

/** What is going on right now. Held in memory only: a restart ends the runs anyway. */
export function createActivity() {
  const sessions = new Map<string, Map<string | null, Run>>();
  const asked = new Map<string, Asked>();
  const questions = new Map<string, string>();
  // The newest plan of a conversation and the threads it has started. It outlives the turn, as its threads do.
  const plans = new Map<string, { total: number; done: number; ended: number; threads: Set<string> }>();

  // What the notch says once, when a plan's last thread ends. A plan that was refused or replaced never gets here.
  const finished = new Map<string, { done: number; total: number; at: number }>();

  // How the last turn of a conversation broke off, if it did, and when each one went quiet.
  const broke = new Map<string, "failed" | "cancelled">();
  const ended = new Map<string, { at: number; failed: boolean }>();
  /** Nothing of the conversation runs any more. One the user stopped is not news to them. */
  const quiet = (sessionId: string) => {
    if (sessions.delete(sessionId) && broke.get(sessionId) !== "cancelled") ended.set(sessionId, { at: Date.now(), failed: broke.has(sessionId) });
  };

  return {
    /** A turn begins. Threads of an earlier turn that still run in the background keep their rows. */
    begin(sessionId: string) {
      const runs = sessions.get(sessionId) ?? new Map();
      // A turn with no thread running starts over: what an earlier plan left undone is not news.
      if (![...runs.keys()].some((threadId) => threadId !== null)) plans.delete(sessionId);
      runs.set(null, { title: "", step: "thinking", at: Date.now() });
      broke.delete(sessionId);
      ended.delete(sessionId);
      sessions.set(sessionId, runs);
    },
    /** The turn ends. What a background thread waits to ask stays, and so does its row. */
    end(sessionId: string) {
      const runs = sessions.get(sessionId);
      runs?.delete(null);
      if (!runs?.size) quiet(sessionId);
      for (const [id, waiting] of asked) if (waiting.sessionId === sessionId && waiting.threadId === null) asked.delete(id);
    },
    note(sessionId: string, threadId: string | null, event: AgentEvent) {
      // A background thread may speak after the turn that started it has ended.
      const runs = sessions.get(sessionId) ?? new Map();
      const run = runs.get(threadId);
      const plan = plans.get(sessionId);
      if (threadId === null && (event.type === "failed" || event.type === "cancelled")) broke.set(sessionId, event.type);
      if (event.type === "thread-start") {
        runs.set(threadId, { title: event.title, step: "starting", at: Date.now(), ...(event.tasks && event.tasks.length > 1 ? { task: { n: 1, total: event.tasks.length } } : {}) });
        plan?.threads.add(threadId!);
      } else if (event.type === "task-start" && run?.task) run.task.n = event.n;
      else if (event.type === "task-added" && run) run.task = { n: run.task?.n ?? 1, total: event.n };
      else if (event.type === "thread-end") {
        // A held thread is not over: it can be taken up again.
        if (event.status !== "held" && plan?.threads.has(threadId!)) {
          if (event.status === "completed") plan.done = Math.min(plan.done + 1, plan.total);
          if (++plan.ended >= plan.total) {
            finished.set(sessionId, { done: plan.done, total: plan.total, at: Date.now() });
            plans.delete(sessionId);
          }
        }
        // What it still asked is moot.
        for (const [id, waiting] of asked) if (waiting.sessionId === sessionId && waiting.threadId === threadId) asked.delete(id);
        runs.delete(threadId);
      } else if (event.type === "tool-start" && run) run.step = stepOf(event.call);
      else if (event.type === "approval") asked.set(event.approvalId, { sessionId, threadId, event, at: Date.now() });
      else if (event.type === "plan") {
        asked.set(event.planId, { sessionId, threadId, event, at: Date.now() });
        plans.set(sessionId, { total: event.tasks.length, done: 0, ended: 0, threads: new Set() });
      } else if (event.type === "thread-ask") questions.set(event.askId, event.question);
      else if (event.type === "thread-escalate") asked.set(event.askId, { sessionId, threadId, event, at: Date.now() });
      else if (event.type === "thread-answer") {
        asked.delete(event.askId);
        questions.delete(event.askId);
      }
      else if (event.type === "approval-answer") asked.delete(event.approvalId);
      else if (event.type === "plan-answer") {
        asked.delete(event.planId);
        if (!event.approved) plans.delete(sessionId);
      }
      // Nothing is kept for a conversation with nothing running.
      if (runs.size) {
        sessions.set(sessionId, runs);
        ended.delete(sessionId);
      } else quiet(sessionId);
    },
    home(store: Store): Home {
      const listed = store.sessions();
      const chat = (id: string) => listed.find((session) => session.id === id)?.title ?? (store.isBot(id) ? "Tandem Bot" : "New chat");
      const projectOf = (id: string) => store.session(id)?.projectId ?? null;
      const projects = store.projects();
      const found = store.find("", undefined, 30);
      return {
        name: "",
        needs: [...asked].map(([id, { sessionId, threadId, event, at }]) => {
          const projectId = projectOf(sessionId);
          // A model wrote the thread's title, and it stands in front of what is being asked.
          const who = redact((threadId && sessions.get(sessionId)?.get(threadId)?.title) || "Coordinator").slice(0, 60);
          const project = projects.find((each) => each.id === projectId);
          const why = event.type === "approval" ? redact(event.reason) : event.type === "thread-escalate" ? "A thread asks you, the coordinator could not answer" : "The plan is waiting for you";
          return {
            id,
            kind: event.type === "thread-escalate" ? ("question" as const) : event.type,
            question: event.type === "thread-escalate" ? (questions.get(id) ?? "") : "",
            sessionId,
            projectId,
            threadId,
            title: `${who} ${titleOf(event, project?.folders.map((folder) => folder.path) ?? [])}`,
            reason: [why, project?.name].filter(Boolean).join(" · "),
            command: event.type === "approval" ? commandOf(event) : "",
            at,
          };
        }),
        running: [...sessions].flatMap(([sessionId, runs]) => {
          // While threads run, the coordinator only waits for them.
          const rows = [...runs].filter(([threadId]) => threadId !== null || runs.size === 1);
          return rows.map(([threadId, run]) => {
            const waiting = [...asked.values()].some((each) => each.sessionId === sessionId && each.threadId === threadId);
            const step = waiting ? "waiting on you" : run.step;
            return { sessionId, projectId: projectOf(sessionId), threadId, title: threadId ? run.title : chat(sessionId), step, startedAt: run.at, waiting, ...(run.task ? { task: { ...run.task } } : {}) };
          });
        }),
        finished: [...finished]
          .filter(([, plan]) => plan.at > Date.now() - 5 * 60_000)
          .map(([sessionId, plan]) => ({ sessionId, name: redact(projects.find((each) => each.id === projectOf(sessionId))?.name ?? chat(sessionId)).slice(0, 60), ...plan })),
        ended: [...ended].filter(([sessionId]) => !store.isBot(sessionId)).map(([sessionId, end]) => ({ sessionId, ...end })),
        plans: [...plans].flatMap(([sessionId, { total, done }]) => (sessions.has(sessionId) ? [{ sessionId, projectId: projectOf(sessionId), done, total }] : [])),
        chats: found.chats.slice(0, 4),
        threads: found.threads.filter((thread) => thread.status !== "running"),
      };
    },
  };
}
