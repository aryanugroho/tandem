import { eventsFromResult, parseTriage, plain, type TriageLabel, type WatchEvent } from "@tandem/core";
import type { Store, Watch } from "@tandem/store";

type Options = {
  store: Store;
  clock: () => number;
  /** Reads what a watch looks at, as the text a read-only MCP tool returned. */
  poll(watch: Watch, signal: AbortSignal): Promise<string>;
  /** Sorts events into labels. It is given no tools; what it answers is checked before it counts. */
  triage(events: WatchEvent[], signal: AbortSignal): Promise<string>;
};

/**
 * Looks at each watch while Tandem is open, and notes what is new. What a watch finds came from outside, so it is
 * only ever sorted into a fixed set of labels and shown on a card made from a template: nothing in it reaches a tool,
 * a rule, a job or an approval. Each event is sorted once, however often it is polled.
 */
export function createWatches({ store, clock, poll, triage }: Options) {
  const active = new Set<Promise<void>>();
  const polling = new Set<string>();
  const errors = new Map<string, string>();
  const controller = new AbortController();

  async function check(watch: Watch, baseline: boolean): Promise<void> {
    const fresh = eventsFromResult(await poll(watch, controller.signal)).filter((event) => !store.knows(watch.id, event.id));
    if (fresh.length > 0) await sort(watch, fresh, baseline);
    if (baseline) store.updateWatch(watch.id, { baselined: true });
  }
  async function sort(watch: Watch, fresh: WatchEvent[], baseline: boolean): Promise<void> {
    // What is there when a watch is made is background, not news.
    // A sorter that fails leaves the events unseen, so the next look sorts them.
    const labels: Map<string, TriageLabel> = baseline ? new Map(fresh.map((event) => [event.id, "ignore"])) : parseTriage(await triage(fresh, controller.signal), fresh);
    const at = clock();
    for (const event of fresh) store.noteEvent(watch.id, event, labels.get(event.id)!, at);
  }

  /** False when it is already being looked at. */
  function begin(watch: Watch): boolean {
    if (polling.has(watch.id)) return false;
    polling.add(watch.id);
    const baseline = !watch.baselined;
    store.updateWatch(watch.id, { lastPolled: clock() });
    const running = check(watch, baseline).then(
      () => void errors.delete(watch.id),
      (cause: Error) => void errors.set(watch.id, plain(cause.message, 200)),
    ).finally(() => {
      active.delete(running);
      polling.delete(watch.id);
    });
    active.add(running);
    return true;
  }

  return {
    begin,
    /** Looks at what is due. */
    tick(): void {
      const now = clock();
      for (const watch of store.watches()) if (watch.enabled && now - watch.lastPolled >= watch.everyMinutes * 60_000) begin(watch);
    },
    checking: (id: string): boolean => polling.has(id),
    /** Why the last look at a watch failed, if it did. */
    error: (id: string): string | null => errors.get(id) ?? null,
    stop: () => controller.abort(),
    settled: () => Promise.all(active).then(() => undefined),
  };
}
