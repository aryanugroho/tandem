// The menu bar item: what it says in the bar, and the panel that drops from it.
import type { Home, Quota } from "@tandem/core";
import { CircleAlert, CornerDownLeft, RefreshCw, Shield } from "@wonderblok/icons/react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { makers } from "./Agents.tsx";
import { pollMilliseconds } from "./App.tsx";
import type { Client, RuntimeChoice } from "./api.ts";
import type { Inbound, MenuShell } from "./connect.ts";
import { BrandMark, ProjectChip } from "./parts.tsx";
import { useMenuBar } from "./prefs.ts";
import { QuotaBar } from "./QuotaBar.tsx";
import { filled, open, openWindows, usedText } from "./windows.ts";

/** One thing at a time, the first that applies: what waits, a quota nearly used up, progress, or just the mark. */
export function trayText(home: Home, quota: Quota): string {
  if (home.needs.length) return `${home.needs.length} !`;
  const full = Math.max(0, ...quota.windows.filter(open).map(filled));
  if (full * 100 >= quota.warnAt) return `${Math.round(full * 100)}%`;
  if (home.plans.length) return `${home.plans.reduce((sum, plan) => sum + plan.done, 0)}/${home.plans.reduce((sum, plan) => sum + plan.total, 0)}`;
  return home.running.length ? "…" : "";
}

/** In the main window, which is never throttled: keeps the menu bar's words current and hears what its panel asks for. */
export function MenuBarHost({ client, menu, children }: { client: Client; menu: MenuShell; children: (inbound: Inbound | undefined) => ReactNode }) {
  const on = useMenuBar();
  const [inbound, setInbound] = useState<Inbound>();
  useEffect(() => menu.listen(setInbound), [menu]);
  useEffect(() => {
    if (!on) return void menu.tray(null);
    let live = true;
    // A daemon that is away leaves the last words; the window itself says what is wrong.
    const look = () => void Promise.all([client.home(), client.quota()]).then(([home, quota]) => live && menu.tray(trayText(home, quota)), () => undefined);
    look();
    const timer = setInterval(look, pollMilliseconds * 3);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [client, menu, on]);
  return children(inbound);
}

const projectKey = "tandem.menuBar.project";
const button = "h-[28px] shrink-0 rounded-radius-md px-space-3 text-ui-strong";
const meta = "text-ui-meta text-ink-2";
const section = "flex flex-col gap-space-2 border-t border-line px-space-4 py-space-3";

function submit(event: FormEvent<HTMLFormElement>, act: (value: string) => unknown) {
  event.preventDefault();
  const field = event.currentTarget.querySelector("input")!;
  const value = field.value.trim();
  if (!value) return;
  field.value = "";
  act(value);
}

const Step = ({ task }: { task: { n: number; total: number } | undefined }) => task && <span className={meta}>task {task.n} of {task.total}</span>;

/** One thing that waits for the user, in the panel and in the notch. `typed`: there is a keyboard to answer with. */
export function NeedCard({ need, task, typed, open, approve, answer }: {
  need: Home["needs"][number];
  task?: { n: number; total: number } | undefined;
  typed?: boolean;
  open(): void;
  approve(ok: boolean): void;
  answer(text: string | null): void;
}) {
  return (
    <article aria-label={need.title} className="flex flex-col gap-space-2 border-line pt-space-1 [&+article]:border-t [&+article]:pt-space-3">
      <p className="flex items-start gap-space-2">
        {need.kind === "approval" ? <Shield size={14} className="mt-[3px] shrink-0 text-warn" aria-hidden="true" /> : <CircleAlert size={14} className="mt-[3px] shrink-0 text-warn" aria-hidden="true" />}
        <span className="min-w-0 flex-1 text-ui-strong break-words">{need.title}</span>
        <Step task={task} />
      </p>
      <p className={meta}>{need.reason}</p>
      {need.question && <p className="selectable max-h-[96px] overflow-y-auto break-words">{need.question}</p>}
      {need.command && <code className="selectable block rounded-radius-md bg-bg p-space-2 font-mono text-ui-code break-all">{need.command}</code>}
      {typed && need.kind === "question" && (
        <form onSubmit={(event) => submit(event, answer)}>
          <input aria-label={`Answer ${need.title}`} placeholder="Answer, then ↵" maxLength={2000} className="h-[28px] w-full rounded-radius-md border border-line bg-surface px-space-2" />
        </form>
      )}
      <div className="flex items-center gap-space-2">
        <button type="button" onClick={open} className={`${button} mr-auto -ml-space-3`}>
          Open in Tandem
        </button>
        {need.kind === "question" ? (
          <button type="button" onClick={() => answer(null)} className={`${button} border border-line`}>
            Let it decide
          </button>
        ) : (
          <button type="button" onClick={() => approve(false)} className={`${button} border border-line`}>
            Deny
          </button>
        )}
        {/* Only what is shown here in full can be allowed from here. */}
        {need.command && (
          <button type="button" onClick={() => approve(true)} className={`${button} bg-primary text-on-primary`}>
            Allow once
          </button>
        )}
      </div>
    </article>
  );
}

export function MenuBar({ client, menu, reconnect }: { client: Client; menu: MenuShell; /** Asks again where the daemon is: a restarted one has a new address. */ reconnect(): Promise<void> }) {
  const [home, setHome] = useState<Home>();
  const [quota, setQuota] = useState<Quota>();
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [runtimes, setRuntimes] = useState<RuntimeChoice[]>([]);
  const [shortcut, setShortcut] = useState(false);
  const [picked, setPicked] = useState(() => localStorage.getItem(projectKey));
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const ask = useRef<HTMLInputElement>(null);

  const fail = useCallback((cause: unknown) => setError((cause as Error).message), []);
  const read = useCallback(() => {
    void Promise.all([client.home(), client.quota()]).then(([nextHome, nextQuota]) => {
      setHome(nextHome);
      setQuota(nextQuota);
      setError("");
    }, (cause) => {
      fail(cause);
      // The next look finds a daemon that was started again.
      void reconnect().catch(fail);
    });
  }, [client, fail, reconnect]);
  useEffect(() => {
    // Each time the panel is opened, and while it stays open.
    const opened = () => {
      void reconnect()
        .catch(fail)
        .then(() => {
          read();
          void client.projects().then(setProjects, fail);
          void client.runtimes().then(setRuntimes, fail);
        });
      void menu.shortcut().then(setShortcut);
      ask.current?.focus();
    };
    const escape = (event: KeyboardEvent) => void (event.key === "Escape" && menu.hide());
    opened();
    window.addEventListener("focus", opened);
    window.addEventListener("keydown", escape);
    const timer = setInterval(() => document.visibilityState === "hidden" || read(), pollMilliseconds * 3);
    return () => {
      window.removeEventListener("focus", opened);
      window.removeEventListener("keydown", escape);
      clearInterval(timer);
    };
  }, [client, menu, read, fail, reconnect]);
  // The window is as tall as what is in it.
  useLayoutEffect(() => void menu.resize(box.current!.offsetHeight));

  // "" is the user's own "No project"; a project that is gone falls back to the first.
  const project = picked === "" ? null : (projects.find((each) => each.id === picked) ?? projects[0])?.id ?? null;
  const done = (work: Promise<unknown>) => void work.then(read, fail);
  const taskOf = (sessionId: string, threadId: string | null) => home?.running.find((run) => run.sessionId === sessionId && run.threadId === threadId)?.task;
  const plan = (id: string | null) => projects.find((each) => each.id === id)?.name;
  const working = home?.running.filter((run) => !run.waiting) ?? [];
  const windows = runtimes.flatMap((runtime) => {
    const window = openWindows(quota?.windows ?? [], runtime.name)[0];
    return window ? [{ runtime, window }] : [];
  });

  return (
    <div className="h-screen overflow-y-auto">
      <div ref={box} className="rounded-radius-ml border border-line bg-surface">
        <div className="flex flex-col gap-space-2 px-space-4 py-space-3">
          <form onSubmit={(event) => submit(event, (text) => void menu.open({ projectId: project, ask: text }))} className="flex items-center gap-space-2 rounded-radius-md border border-line px-space-3 focus-within:border-accent">
            <input ref={ask} aria-label="Ask Tandem" placeholder="Ask Tandem, or start threads" className="h-[36px] min-w-0 flex-1 bg-transparent outline-none" />
            <CornerDownLeft size={14} className="text-ink-2" aria-hidden="true" />
          </form>
          <div className="flex items-center gap-space-2">
            <span className={meta}>Start in</span>
            <ProjectChip
              label="Start in"
              none="No project"
              value={project}
              projects={projects}
              onPick={(id) => {
                localStorage.setItem(projectKey, id ?? "");
                setPicked(id ?? "");
              }}
            />
            {shortcut && <kbd className={`ml-auto font-sans ${meta}`}>⌥ Space</kbd>}
          </div>
          {error && (
            <p role="alert" className="text-ui-meta text-danger">
              {error}
            </p>
          )}
        </div>

        {!!home?.needs.length && (
          <section aria-label="Needs you" className={section}>
            <h2 className="text-ui-label text-warn">Needs you · {home.needs.length}</h2>
            {home.needs.map((need) => (
              <NeedCard
                key={need.id}
                need={need}
                task={taskOf(need.sessionId, need.threadId)}
                typed
                open={() => void menu.open({ sessionId: need.sessionId, projectId: need.projectId, threadId: need.threadId })}
                approve={(ok) => done(client.approve(need.id, ok))}
                answer={(text) => done(client.answerAsk(need.id, text))}
              />
            ))}
          </section>
        )}

        {(!!home?.plans.length || !!working.length) && (
          <section aria-label="Working" className={section}>
            {home!.plans.length ? (
              home!.plans.map((each) => (
                <div key={each.sessionId} className="flex flex-col gap-space-2">
                  <p className="flex items-center">
                    <span className="text-ui-label text-ink-2">{plan(each.projectId) ? `Plan in ${plan(each.projectId)}` : "Plan"}</span>
                    <span className={`ml-auto ${meta}`}>
                      {each.done} of {each.total} done
                    </span>
                  </p>
                  <div className="flex gap-space-1" aria-hidden="true">
                    {Array.from({ length: each.total }, (_, index) => (
                      <span key={index} className={`h-[4px] flex-1 rounded-radius-full ${index < each.done ? "bg-accent" : "bg-line"}`} />
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <h2 className="text-ui-label text-ink-2">Working</h2>
            )}
            {working.map((run) => (
              <button
                key={`${run.sessionId}:${run.threadId}`}
                type="button"
                onClick={() => void menu.open({ sessionId: run.sessionId, projectId: run.projectId, threadId: run.threadId })}
                className="flex items-center gap-space-2 text-left"
              >
                <span className="size-[8px] shrink-0 rounded-radius-full bg-accent" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-ui-strong">{run.title}</span>
                <Step task={run.task} />
                <span className={`${meta} max-w-[40%] truncate`}>{run.step}</span>
              </button>
            ))}
          </section>
        )}

        {!!windows.length && (
          <section aria-label="Quota" className={section}>
            <p className="flex items-center">
              <span className="text-ui-label text-ink-2">Quota</span>
              <button type="button" aria-label="Refresh quota" onClick={read} className="ml-auto text-ink-2">
                <RefreshCw size={14} aria-hidden="true" />
              </button>
            </p>
            {windows.map(({ runtime, window }) => (
              <div key={runtime.id} className="flex items-center gap-space-2">
                <BrandMark model={`${makers[runtime.id]}:`} />
                <span className="w-[96px] shrink-0 truncate">{runtime.name}</span>
                <span className="flex-1">
                  <QuotaBar used={filled(window)} warn={filled(window) * 100 >= quota!.warnAt} />
                </span>
                <span className={`w-[72px] shrink-0 text-right ${meta}`}>{usedText(window)}</span>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
