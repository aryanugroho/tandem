import type { WatchKind } from "@tandem/core";
import { watchKinds } from "@tandem/core";
import { CalendarClock, CircleAlert, RefreshCw, Trash, X } from "@wonderblok/icons/react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { Client, InboxCard, JobView, McpItem, WatchView } from "./api.ts";
import { Companion } from "./Companion.tsx";
import { Toggle } from "./parts.tsx";

type Place = { id: string; name: string };
const field = "h-[32px] rounded-radius-md border border-line bg-surface px-space-2";
const kindNames: Record<WatchKind, string> = { ci: "CI", sentry: "Sentry", review: "Pull requests", issues: "Issues", changes: "Files" };

/** What a watch found, as cards. Their words come from outside and are shown as plain text; only "Fix it" asks the bot to act. */
export function InboxCards({ cards, places, busy, onFix, onShow, onDismiss }: { cards: InboxCard[]; places: Place[]; busy?: boolean; onFix?(card: InboxCard): void; onShow(url: string): void; onDismiss(card: InboxCard): void }) {
  return (
    <ul className="flex flex-col divide-y divide-line">
      {cards.map((card) => (
        <li key={card.id} className="flex flex-wrap items-center gap-space-3 py-space-3">
          <CircleAlert size={16} className={`shrink-0 ${card.label === "digest" ? "text-ink-2" : "text-warn"}`} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-ui-strong break-words">{card.title}</p>
            {card.detail !== "" && <p className="text-ui-meta text-ink-2 break-words">{card.detail}</p>}
            <p className="text-ui-meta text-ink-2">{places.find((place) => place.id === card.projectId)?.name}</p>
          </div>
          {card.label === "act" && onFix && (
            <button type="button" aria-label={`Fix ${card.title}`} disabled={busy} onClick={() => onFix(card)} className="h-[28px] shrink-0 rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary disabled:opacity-40">
              Fix it
            </button>
          )}
          {card.url !== null && (
            <button type="button" aria-label={`Show ${card.title}`} onClick={() => onShow(card.url!)} className="h-[28px] shrink-0 px-space-2 text-ui-strong">
              Show me
            </button>
          )}
          <button type="button" aria-label={`Dismiss ${card.title}`} onClick={() => onDismiss(card)} className="flex size-[24px] shrink-0 items-center justify-center text-ink-2">
            <X size={14} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** At the top of Tandem Bot's chat: what its watches found since it was last cleared. */
export function BriefCard({ cards, places, busy, onFix, onShow, onDismiss }: { cards: InboxCard[]; places: Place[]; busy: boolean; onFix(card: InboxCard): void; onShow(url: string): void; onDismiss(card: InboxCard): void }) {
  const projects = new Set(cards.map((card) => card.projectId)).size;
  return (
    <section aria-label="Brief" className="mt-space-2 rounded-radius-ml border border-line bg-island px-space-4 py-space-2">
      <h3 className="pt-space-2 text-ui-strong">
        Brief <span className="text-ui-meta font-normal text-ink-2">{cards.length} {cards.length === 1 ? "thing" : "things"} · {projects} {projects === 1 ? "project" : "projects"}</span>
      </h3>
      <InboxCards cards={cards} places={places} busy={busy} onFix={onFix} onShow={onShow} onDismiss={onDismiss} />
    </section>
  );
}

function AddWatch({ client, places, onClose, onAdded, onError }: { client: Client; places: Place[]; onClose(): void; onAdded(): void; onError(cause: unknown): void }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<WatchKind>("ci");
  const [projectId, setProjectId] = useState(places[0]!.id);
  const [servers, setServers] = useState<McpItem[]>([]);
  const [server, setServer] = useState("");
  const [tool, setTool] = useState("");
  const [args, setArgs] = useState("{}");
  const [every, setEvery] = useState(10);
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState(false);

  // A watch only reads, and only through a server that is on for the project and that is not from its own files.
  useEffect(() => {
    let current = true;
    // The last project's servers are not this one's.
    setServers([]);
    setServer("");
    void client.mcp(projectId).then((found) => {
      if (!current) return;
      const usable = found.servers.filter((each) => each.on && each.scope !== "repo" && each.tools.some((each) => !each.writes));
      setServers(usable);
      setServer(usable[0]?.name ?? "");
    }, onError);
    return () => void (current = false);
  }, [client, projectId, onError]);
  const reads = servers.find((each) => each.name === server)?.tools.filter((each) => !each.writes) ?? [];
  useEffect(() => setTool(reads[0]?.name ?? ""), [server, servers]);

  const add = (event: FormEvent) => {
    event.preventDefault();
    let parsed: unknown;
    try {
      parsed = JSON.parse(args);
    } catch {
      return setProblem("The arguments are not valid JSON.");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return setProblem("The arguments must be an object, like { }.");
    setProblem("");
    setPending(true);
    client.createWatch({ name, kind, projectId, server, tool, args: parsed as Record<string, unknown>, everyMinutes: every }).then(
      () => (onAdded(), onClose()),
      (cause) => (setPending(false), onError(cause)),
    );
  };
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-shadow">
      <form role="dialog" aria-modal="true" aria-label="New watch" onSubmit={add} className="flex max-h-[90vh] w-[480px] flex-col gap-space-3 overflow-y-auto rounded-radius-ml bg-surface p-space-5 shadow-xl">
        <div className="flex items-start gap-space-3">
          <div className="flex-1">
            <h2 className="text-ui-strong">New watch</h2>
            <p className="text-ui-meta text-ink-2">Tandem Bot reads one tool every so often and tells you what is new. It only reads.</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="flex size-[24px] items-center justify-center">
            <X size={14} />
          </button>
        </div>
        <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
          Name
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} required className={`${field} text-ink`} />
        </label>
        <div className="flex items-center justify-between text-ui-label text-ink-2">
          <label htmlFor="watch-kind">Looks at</label>
          <select id="watch-kind" value={kind} onChange={(event) => setKind(event.target.value as WatchKind)} className={field}>
            {watchKinds.map((each) => (
              <option key={each} value={each}>
                {kindNames[each]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center justify-between text-ui-label text-ink-2">
          <label htmlFor="watch-project">Project</label>
          <select id="watch-project" value={projectId} onChange={(event) => setProjectId(event.target.value)} className={field}>
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </select>
        </div>
        {servers.length === 0 ? (
          <p className="text-ui-meta text-ink-2">No MCP server that is on for this project has a tool that only reads. Add or turn one on in Settings, MCP.</p>
        ) : (
          <>
            <div className="flex items-center justify-between text-ui-label text-ink-2">
              <label htmlFor="watch-server">Server</label>
              <select id="watch-server" value={server} onChange={(event) => setServer(event.target.value)} className={field}>
                {servers.map((each) => (
                  <option key={each.id} value={each.name}>
                    {each.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between text-ui-label text-ink-2">
              <label htmlFor="watch-tool">Tool</label>
              <select id="watch-tool" value={tool} onChange={(event) => setTool(event.target.value)} className={field}>
                {reads.map((each) => (
                  <option key={each.name} value={each.name}>
                    {each.name}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
              Arguments, as JSON
              <textarea value={args} onChange={(event) => setArgs(event.target.value)} rows={3} className="rounded-radius-md border border-line bg-surface p-space-2 font-mono text-ui-code text-ink" />
            </label>
          </>
        )}
        <div className="flex items-center justify-between text-ui-label text-ink-2">
          <label htmlFor="watch-every">Every</label>
          <select id="watch-every" value={every} onChange={(event) => setEvery(Number(event.target.value))} className={field}>
            {[5, 10, 30, 60].map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} min
              </option>
            ))}
          </select>
        </div>
        <p className="text-ui-meta text-ink-2">What is there now is taken as background. Only what is new after that is sorted.</p>
        {problem !== "" && <p role="alert" className="text-ui-meta text-danger">{problem}</p>}
        <div className="flex items-center justify-end gap-space-2">
          <button type="button" onClick={onClose} className="h-[30px] px-space-3">
            Cancel
          </button>
          <button type="submit" disabled={pending || servers.length === 0 || tool === ""} className="h-[30px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary disabled:opacity-40">
            Add watch
          </button>
        </div>
      </form>
    </div>
  );
}

/** What Tandem Bot looks at: its watches by project, and the jobs it runs on a schedule. */
export function WatchingPanel({ client, places, onClose, onError }: { client: Client; places: Place[]; onClose(): void; onError(cause: unknown): void }) {
  const [watches, setWatches] = useState<WatchView[]>([]);
  const [jobs, setJobs] = useState<JobView[]>([]);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    void client.watches().then(setWatches, onError);
    void client.jobs().then(setJobs, onError);
  }, [client, onError]);
  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === "hidden" || load(), 5000);
    return () => clearInterval(timer);
  }, [load]);
  const mine = places.filter((place) => watches.some((watch) => watch.projectId === place.id));
  return (
    <aside aria-label="Watching" className="flex w-[320px] shrink-0 flex-col gap-space-3 overflow-y-auto border-l border-line p-space-4">
      <div className="flex items-center gap-space-2">
        <h3 className="flex-1 text-ui-strong">Watching</h3>
        <button type="button" aria-label="Close watching" onClick={onClose} className="flex size-[24px] items-center justify-center text-ink-2">
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <p className="rounded-radius-md bg-bg p-space-3 text-ui-meta text-ink-2">Tandem Bot looks at these while Tandem is open, and tells you what is new.</p>
      {watches.length === 0 && <p className="text-ui-meta text-ink-2">Nothing watched yet.</p>}
      {mine.map((place) => (
        <section key={place.id} aria-label={place.name} className="flex flex-col gap-space-1">
          <h4 className="text-ui-label text-ink-2">{place.name}</h4>
          {watches
            .filter((watch) => watch.projectId === place.id)
            .map((watch) => (
              <div key={watch.id} className="flex items-center gap-space-2 py-space-1">
                <Companion size={24} mark hat={watch.hat ?? undefined} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-ui-strong">{watch.name}</p>
                  <p className="truncate text-ui-meta text-ink-2">
                    {kindNames[watch.kind]} · every {watch.everyMinutes} min{watch.checking ? " · looking" : ""}
                  </p>
                  {watch.error !== null && <p className="text-ui-meta text-danger break-words">{watch.error}</p>}
                </div>
                <button type="button" aria-label={`Look at ${watch.name} now`} onClick={() => void client.checkWatch(watch.id).then(load, onError)} className="flex size-[24px] shrink-0 items-center justify-center text-ink-2">
                  <RefreshCw size={14} aria-hidden="true" />
                </button>
                <button type="button" aria-label={`Remove ${watch.name}`} onClick={() => void client.removeWatch(watch.id).then(load, onError)} className="flex size-[24px] shrink-0 items-center justify-center text-ink-2">
                  <Trash size={14} aria-hidden="true" />
                </button>
                <Toggle label={`Watch ${watch.name}`} on={watch.enabled} onChange={(enabled) => void client.saveWatch(watch.id, { enabled }).then(load, onError)} />
              </div>
            ))}
        </section>
      ))}
      <button type="button" onClick={() => setAdding(true)} disabled={places.length === 0} className="h-[30px] self-start rounded-radius-md border border-line px-space-3 disabled:opacity-40">
        Add watch
      </button>
      {jobs.length > 0 && (
        <section aria-label="On a schedule" className="flex flex-col gap-space-1">
          <h4 className="text-ui-label text-ink-2">On a schedule</h4>
          {jobs.map((job) => (
            <div key={job.id} className="flex items-center gap-space-2 py-space-1">
              <CalendarClock size={16} className="shrink-0 text-ink-2" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-ui-strong">{job.name}</p>
                <p className="truncate text-ui-meta text-ink-2">
                  {job.summary} · {places.find((place) => place.id === job.projectId)?.name ?? "all projects"}
                </p>
              </div>
              <Toggle label={`Run ${job.name}`} on={job.enabled} onChange={(enabled) => void client.saveJob(job.id, { enabled }).then(load, onError)} />
            </div>
          ))}
        </section>
      )}
      {adding && <AddWatch client={client} places={places} onClose={() => setAdding(false)} onAdded={load} onError={onError} />}
    </aside>
  );
}
