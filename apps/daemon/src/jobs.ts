import { type AgentEvent, lastRun } from "@tandem/core";
import type { Job, JobRunStatus, Store } from "@tandem/store";

type Options = {
  store: Store;
  clock: () => number;
  /** Whether a conversation is in the middle of a turn. */
  busy(sessionId: string): boolean;
  /** Runs one turn in Tandem Bot's chat, passing each event line on. */
  run(sessionId: string, text: string, model: string | undefined, write: (line: string) => void): Promise<void>;
};

const short = (text: string) => text.split("\n").find((line) => line.trim() !== "")?.trim().slice(0, 120) ?? "";

/**
 * Starts Tandem Bot's jobs while Tandem is open. A job that came due while it was closed runs once when it is
 * open again, not once for each time it missed. A job is the user's own text: nothing the bot reads can add one.
 */
export function createJobs({ store, clock, busy, run }: Options) {
  const active = new Set<Promise<void>>();

  async function execute(job: Job): Promise<void> {
    const id = store.startRun(job.id, clock());
    // No answer yet means it is waiting: for the user's approval, or for the quota to reset.
    let status: JobRunStatus = "held";
    let summary = "Waiting for you, or for the quota to reset";
    try {
      await run(store.botSession(job.projectId).id, `Job: ${job.name}\n\n${job.prompt}`, job.model ?? undefined, (line) => {
        const { event } = JSON.parse(line) as { event: AgentEvent };
        if (event.type === "done") [status, summary] = ["done", short(event.text) || "Done"];
        if (event.type === "failed") [status, summary] = ["failed", short(event.reason)];
      });
    } catch (cause) {
      [status, summary] = ["failed", short(cause instanceof Error ? cause.message : String(cause)) || "Failed"];
    }
    store.finishRun(id, status, summary);
  }

  const start = (job: Job) => {
    const running = execute(job).finally(() => active.delete(running));
    active.add(running);
  };

  return {
    start,
    /** Starts what came due since the last look. */
    tick(): void {
      const now = clock();
      for (const job of store.jobs()) {
        const due = lastRun(job.schedule, now);
        if (!job.enabled || due <= job.lastDue) continue;
        // The chat is in use: look again at the next tick rather than lose this time.
        if (busy(store.botSession(job.projectId).id)) continue;
        store.updateJob(job.id, { lastDue: due });
        start(job);
      }
    },
    /** Resolves when every run that was started has ended. */
    settled: () => Promise.all(active).then(() => undefined),
  };
}
