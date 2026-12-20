import type { AddResult, BackgroundJob, SteerKind, SteerResult } from "@tandem/agent";
import { redact } from "@tandem/tools";

type Plan = { id: string; sessionId: string; entries: Entry[]; reports: string[]; left: number; serial: boolean; dropped: boolean };
type Entry = { plan: Plan; index: number; job: BackgroundJob; threads: string[]; controller: AbortController | null; started: boolean; ended: boolean };

export type BackgroundOptions = {
  /** How many threads of one conversation may run at once. */
  slots(): number;
  /** Every thread of a plan has ended. Not called after a cancel or a stop. */
  ended(sessionId: string, planId: string, reports: string): void;
  /** The conversation has no thread running or waiting any more. */
  idle(sessionId: string): void;
};

/**
 * The threads of approved plans, which run after the turn that started them has ended.
 * shortcut: the cap is per conversation, not for the whole app; a queue that is saved is not kept, so a restart drops what waited.
 */
export function createBackground({ slots, ended, idle }: BackgroundOptions) {
  const plans = new Map<string, Plan>();
  const owner = new Map<string, Entry>();
  const settled = new Set<Promise<void>>();
  let stopping = false;

  const entriesOf = (sessionId: string) => [...plans.values()].filter((plan) => plan.sessionId === sessionId).flatMap((plan) => plan.entries);
  const live = (sessionId: string) => entriesOf(sessionId).filter((entry) => !entry.ended);
  const working = (sessionId: string) => live(sessionId).length > 0;

  /** One at a time while a thread of its plan writes in place, as before; and only one thread that writes in the whole conversation. */
  function canStart(entry: Entry, running: Entry[]) {
    if (running.length >= slots()) return false;
    if (entry.plan.serial && running.some((other) => other.plan === entry.plan)) return false;
    return !(entry.job.edits && running.some((other) => other.job.edits));
  }

  function pump(sessionId: string) {
    if (stopping) return;
    for (;;) {
      const all = live(sessionId);
      const running = all.filter((entry) => entry.started);
      const next = all.find((entry) => !entry.started && !entry.plan.dropped && canStart(entry, running));
      if (!next) return;
      launch(next);
    }
  }

  function launch(entry: Entry) {
    entry.started = true;
    entry.controller = new AbortController();
    const run = (async () => {
      let report: string;
      try {
        report = await entry.job.run(entry.controller!.signal, (id) => {
          entry.threads.push(id);
          owner.set(id, entry);
        });
      } catch (error) {
        report = `## ${entry.job.title} (failed)\n${redact(error instanceof Error ? error.message : String(error))}`;
      }
      finish(entry, report);
    })();
    settled.add(run);
    void run.finally(() => settled.delete(run));
  }

  function finish(entry: Entry, report: string) {
    const { plan } = entry;
    entry.ended = true;
    plan.reports[entry.index] = report;
    plan.left--;
    for (const id of entry.threads) owner.delete(id);
    pump(plan.sessionId);
    const last = plan.left === 0;
    if (last) plans.delete(plan.id);
    if (!working(plan.sessionId)) idle(plan.sessionId);
    if (last && !plan.dropped && !stopping) ended(plan.sessionId, plan.id, plan.reports.join("\n\n"));
  }

  /** Nothing of this conversation goes on, and no reports turn follows. */
  function cancel(sessionId: string) {
    for (const plan of [...plans.values()].filter((each) => each.sessionId === sessionId)) {
      plan.dropped = true;
      for (const entry of plan.entries) {
        if (entry.ended) continue;
        if (entry.started) entry.controller!.abort();
        else {
          entry.ended = true;
          plan.left--;
        }
      }
      if (plan.left === 0) plans.delete(plan.id);
    }
    if (!working(sessionId)) idle(sessionId);
  }

  return {
    start(sessionId: string, planId: string, jobs: BackgroundJob[]) {
      const plan: Plan = { id: planId, sessionId, entries: [], reports: [], left: jobs.length, serial: jobs.some((job) => job.edits), dropped: false };
      plan.entries = jobs.map((job, index) => ({ plan, index, job, threads: [], controller: null, started: false, ended: false }));
      plans.set(planId, plan);
      pump(sessionId);
    },
    working,
    /** What shows in the Threads tab: who runs, and who waits for a free place. */
    state(sessionId: string) {
      const all = live(sessionId);
      const pick = (entry: Entry) => ({ planId: entry.plan.id, index: entry.index, title: entry.job.title });
      return { running: all.filter((entry) => entry.started).map((entry) => ({ ...pick(entry), threads: [...entry.threads] })), waiting: all.filter((entry) => !entry.started).map(pick), slots: slots() };
    },
    /** Stops this one thread. The others of its plan go on, and a waiting one takes its place. */
    stopThread(threadId: string) {
      const entry = owner.get(threadId);
      if (!entry) return false;
      entry.controller!.abort();
      return true;
    },
    /** The user's own words become one more task of this thread, if it still runs and has room. */
    addTask(threadId: string, brief: string): AddResult | "none" {
      const entry = owner.get(threadId);
      // After a hand-off the first thread is over, and the task would go to the one that took over.
      if (!entry || entry.threads.at(-1) !== threadId) return "none";
      const title = brief.split("\n").map((line) => line.replace(/[\p{Cc}\p{Cf}]/gu, "").trim()).find(Boolean)?.slice(0, 80) ?? "More work";
      return entry.job.add({ title, brief, ...(entry.job.edits ? { edits: true } : {}) });
    },
    /** The coordinator passes the user's words to the running thread with this title. */
    steer(sessionId: string, title: string, text: string, kind?: SteerKind): SteerResult | "none" | "ambiguous" {
      const wanted = title.toLowerCase();
      const found = live(sessionId).filter((each) => each.started && each.job.title.toLowerCase() === wanted);
      // Two threads with one title: guessing could put the words into a thread that edits.
      if (found.length > 1) return "ambiguous";
      return found[0] ? found[0].job.steer(text, kind) : "none";
    },
    /** Pause the running thread after its current step, or let it go on. */
    pause(threadId: string, on: boolean): "ok" | "none" | "unsupported" {
      const entry = owner.get(threadId);
      if (!entry || entry.threads.at(-1) !== threadId) return "none";
      const result = entry.job.pause(on);
      return result === "closed" ? "none" : result;
    },
    /** What each running thread says it is doing. */
    report(sessionId: string) {
      return live(sessionId).filter((each) => each.started).map((each) => ({ title: each.job.title, status: each.job.status() }));
    },
    /** Starts a waiting thread now, even when every place is taken: the user asked. A second thread that writes still waits. */
    startNow(sessionId: string, planId: string, index: number): "started" | "none" | "busy" {
      const entry = plans.get(planId)?.entries[index];
      if (!entry || entry.plan.sessionId !== sessionId || entry.started || entry.ended || entry.plan.dropped) return "none";
      if (entry.job.edits && live(sessionId).some((other) => other.started && other.job.edits)) return "busy";
      launch(entry);
      return "started";
    },
    cancel,
    /** The daemon is stopping: every thread is cancelled, and nothing new starts. */
    async stop() {
      stopping = true;
      for (const sessionId of new Set([...plans.values()].map((plan) => plan.sessionId))) cancel(sessionId);
      await Promise.all(settled);
    },
  };
}
