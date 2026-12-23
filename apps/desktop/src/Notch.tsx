// The notch: what waits for the user or just finished, out of the top of the screen and back again.
import type { Home, Quota, QuotaReading } from "@tandem/core";
import { CircleCheck, Gauge } from "@wonderblok/icons/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { pollMilliseconds } from "./App.tsx";
import type { Client } from "./api.ts";
import type { MenuShell } from "./connect.ts";
import { NeedCard } from "./MenuBar.tsx";
import { type Alerts, alerts } from "./prefs.ts";
import { filled, open, resetText, windowName } from "./windows.ts";

type Need = Home["needs"][number];
type Plan = Home["finished"][number];
export type Alert = { key: string } & ({ kind: "need"; need: Need } | { kind: "plan"; plan: Plan } | { kind: "quota"; window: QuotaReading });

/** A window's reset time can move a little with each reading, so it is not part of what names it. */
const lowKey = (window: QuotaReading) => `quota:${window.agent}:${window.kind}`;
const low = (quota: Quota) => quota.windows.filter((window) => open(window) && filled(window) >= 0.8);

/** Everything there is to say, in the order it is said: what waits for the user, a finished plan, a quota nearly gone. */
function alertsIn(home: Home, quota: Quota, on: Alerts, since: number): Alert[] {
  return [
    ...(on.needs ? [...home.needs].sort((a, b) => a.at - b.at).map((need): Alert => ({ key: need.id, kind: "need", need })) : []),
    // Only what finished while Tandem was running is news.
    ...(on.plans ? home.finished.filter((plan) => plan.at >= since).map((plan): Alert => ({ key: `${plan.sessionId}:${plan.at}`, kind: "plan", plan })) : []),
    ...(on.quota ? low(quota).map((window): Alert => ({ key: lowKey(window), kind: "quota", window })) : []),
  ];
}

/** The one thing to say now. */
export function alertFor(home: Home, quota: Quota, on: Alerts, seen: ReadonlySet<string>, since: number): Alert | undefined {
  return alertsIn(home, quota, on, since).find((alert) => !seen.has(alert.key));
}

/** The alert in two lines, as a banner says it too. */
function words(alert: Alert): [string, string] {
  if (alert.kind === "need") return [alert.need.title, alert.need.reason];
  if (alert.kind === "plan") return ["Plan finished", `${alert.plan.name} · ${alert.plan.done} of ${alert.plan.total} steps`];
  const { window } = alert;
  return [`${window.agent}: ${Math.round((1 - filled(window)) * 100)}% left`, [windowName(window), resetText(window.resetsAt)].filter(Boolean).join(" · ")];
}

export function Notch({ client, menu, reconnect, notify }: { client: Client; menu: MenuShell; reconnect(): Promise<void>; notify(title: string, body: string): void }) {
  const [news, setNews] = useState<{ home: Home; quota: Quota }>();
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [since] = useState(Date.now);
  const [inset, setInset] = useState(0);
  const [armed, setArmed] = useState("");
  const [held, setHeld] = useState<Alert>();
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const size = useRef("");

  const fail = useCallback((cause: unknown) => setError((cause as Error).message), []);
  const read = useCallback(() => {
    void Promise.all([client.home(), client.quota()]).then(
      ([home, quota]) => {
        setNews({ home, quota });
        // A quota that filled up again after having room is news again.
        const still = new Set(low(quota).map(lowKey));
        setSeen((before) => new Set([...before].filter((key) => !key.startsWith("quota:") || still.has(key))));
      },
      // The next look finds a daemon that was started again.
      () => void reconnect().catch(fail),
    );
  }, [client, fail, reconnect]);
  // Hidden is how it rests, so it looks whether or not it is seen.
  useEffect(() => {
    read();
    const timer = setInterval(read, pollMilliseconds * 3);
    return () => clearInterval(timer);
  }, [read]);

  const alert = news && alertFor(news.home, news.quota, alerts(), seen, since);
  const key = alert?.key;
  const dismiss = useCallback((gone: string) => setSeen((before) => new Set(before).add(gone)), []);
  // A click elsewhere puts away all there is to say, not only what is out: the menu bar keeps counting it.
  useEffect(
    () =>
      menu.tucked(() => {
        if (news) setSeen((before) => new Set([...before, ...alertsIn(news.home, news.quota, alerts(), since).map((each) => each.key)]));
      }),
    [menu, news, since],
  );
  useEffect(() => {
    setError("");
    setArmed("");
    if (!alert) {
      // It goes back in before the panel is taken away.
      const gone = setTimeout(() => setHeld(undefined), 200);
      return () => clearTimeout(gone);
    }
    setHeld(alert);
    // A click meant for the last request must not answer this one.
    const ready = setTimeout(() => setArmed(alert.key), 500);
    // News goes by itself; a request stays until it is answered or put away.
    const leave = alert.kind === "need" ? undefined : setTimeout(() => dismiss(alert.key), 4000);
    return () => {
      clearTimeout(ready);
      clearTimeout(leave);
    };
    // Only a different alert starts the clocks again, not a new reading of the same one.
  }, [key]);

  const shown = alert ?? held;
  const width = shown?.kind === "need" ? 420 : 320;
  useLayoutEffect(() => {
    const next = shown ? `${shown.key} ${width} ${box.current!.offsetHeight}` : "";
    if (next === size.current) return;
    size.current = next;
    if (!shown) return void menu.notchHide();
    void menu.notchShow(width, box.current!.offsetHeight).then((taken) => {
      if (typeof taken === "number") setInset(taken);
      else if (taken === null) {
        notify(...words(shown));
        dismiss(shown.key);
      }
    }, fail);
  });

  if (!shown) return null;
  const done = (work: Promise<unknown>) => void work.then(read, fail);
  const need = shown.kind === "need" ? shown.need : undefined;
  const [title, body] = words(shown);
  return (
    <div
      key={shown.key}
      className={`${alert ? "notch-in" : "notch-out"} text-ink ${inset ? "rounded-b-[20px]" : "rounded-[20px]"}`}
      // The camera's own black in every theme, so it is one shape with the hardware.
      style={{ width, paddingTop: inset, background: "black" }}
    >
      <div ref={box} className="flex flex-col gap-space-2 px-space-4 py-space-3">
        {need ? (
          <fieldset disabled={armed !== need.id || !alert} className="contents">
            <NeedCard
              need={need}
              task={news!.home.running.find((run) => run.sessionId === need.sessionId && run.threadId === need.threadId)?.task}
              open={() => {
                dismiss(need.id);
                void menu.open({ sessionId: need.sessionId, projectId: need.projectId, threadId: need.threadId });
              }}
              approve={(ok) => done(client.approve(need.id, ok))}
              answer={(text) => done(client.answerAsk(need.id, text))}
            />
          </fieldset>
        ) : (
          <div role="status" className="flex items-center gap-space-2">
            {shown.kind === "plan" ? <CircleCheck size={16} className="shrink-0 text-ok" aria-hidden="true" /> : <Gauge size={16} className="shrink-0 text-warn" aria-hidden="true" />}
            <span className="min-w-0">
              <span className="block truncate text-ui-strong">{title}</span>
              <span className="block truncate text-ui-meta text-ink-2">{body}</span>
            </span>
          </div>
        )}
        {error && (
          <p role="alert" className="text-ui-meta text-danger">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
