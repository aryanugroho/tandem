import { type BotPrefs, type BotRules, isClock } from "@tandem/core";
import { useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { Toggle } from "./parts.tsx";

const row = "flex min-h-[50px] items-center gap-space-3 px-space-3 py-space-2 [&+&]:border-t [&+&]:border-line";
const card = "flex flex-col rounded-radius-ml border border-line bg-surface";

const own = [["own", "On its own"], ["ask", "Ask me first"]] as const;
const rows = [
  { name: "read", label: "Read, search and summarize", options: own },
  { name: "ownBranches", label: "Push to its own branches, open draft PRs", options: own },
  { name: "outward", label: "Merge, deploy, comment or send as you", options: [["ask", "Ask me first"], ["never", "Never"]] },
] as const;

export function BotSettings({ client, onError }: { client: Client; onError(cause: unknown): void }) {
  const [rules, setRules] = useState<BotRules>();
  const [prefs, setPrefs] = useState<BotPrefs>();
  useEffect(() => void client.botRules().then(setRules, onError), [client, onError]);
  useEffect(() => void client.botPrefs().then(setPrefs, onError), [client, onError]);
  if (!rules || !prefs) return null;
  const savePrefs = (change: Partial<BotPrefs>) => void client.saveBotPrefs(change).then(setPrefs, onError);
  const quiet = "ml-auto flex shrink-0 items-center gap-space-2 text-ink-2";
  const time = "rounded-radius-md border border-line bg-surface px-space-2 text-ink";
  return (
    <div className="flex flex-col gap-space-5">
      <section className="flex flex-col gap-space-2">
        <h3 className="text-ui-label text-ink-2">When it messages you</h3>
        <div className={card}>
          <div className={row}>
            <span className="flex flex-col">
              <span>Tandem Bot is on</span>
              <span className="text-ui-meta text-ink-2">Off, its watches and jobs wait until you turn it on</span>
            </span>
            <span className="ml-auto">
              <Toggle label="Tandem Bot is on" on={prefs.on} onChange={(on) => savePrefs({ on })} />
            </span>
          </div>
          <label className={row}>
            <span className="flex flex-col">
              <span>Something needs you</span>
              <span className="text-ui-meta text-ink-2">A failing build, a spike, a decision</span>
            </span>
            <select aria-label="Something needs you" className="ml-auto shrink-0 rounded-radius-md border border-line bg-surface px-space-2" value={prefs.needsYou} onChange={(event) => savePrefs({ needsYou: event.target.value as BotPrefs["needsYou"] })}>
              <option value="now">Right away</option>
              <option value="brief">In the next brief</option>
            </select>
          </label>
          <p className={row}>
            <span>Everything else</span>
            <span className="ml-auto shrink-0 text-ink-2">In the next brief</span>
          </p>
          <div className={row}>
            <span className="flex flex-col">
              <span>Quiet hours</span>
              <span className="text-ui-meta text-ink-2">Nothing is said out loud, it waits in the brief. The same two times mean no quiet hours</span>
            </span>
            <span className={quiet}>
              <input type="time" aria-label="Quiet from" className={time} value={prefs.quietFrom} onChange={(event) => isClock(event.target.value) && savePrefs({ quietFrom: event.target.value })} />
              to
              <input type="time" aria-label="Quiet until" className={time} value={prefs.quietTo} onChange={(event) => isClock(event.target.value) && savePrefs({ quietTo: event.target.value })} />
            </span>
          </div>
        </div>
      </section>
      <section className="flex flex-col gap-space-2">
        <h3 className="text-ui-label text-ink-2">Where it works</h3>
        <dl className={card}>
          {([["Runs in", "Runs while Tandem is open", "This Mac"], ["Runtime", "Outside agents bring their own tools, which these rules cannot see", "Native"]] as const).map(
            ([label, about, value]) => (
              <div key={label} className={row}>
                <dt className="flex flex-col">
                  <span>{label}</span>
                  <span className="text-ui-meta text-ink-2">{about}</span>
                </dt>
                <dd className="ml-auto shrink-0 text-ink-2">{value}</dd>
              </div>
            ),
          )}
        </dl>
      </section>
      <section className="flex flex-col gap-space-2">
        <h3 className="text-ui-label text-ink-2">What it can do</h3>
        <div className={card}>
          {rows.map((each) => (
            <label key={each.name} className={row}>
              <span>{each.label}</span>
              <select
                aria-label={each.label}
                className="ml-auto shrink-0 rounded-radius-md border border-line bg-surface px-space-2"
                value={rules[each.name]}
                onChange={(event) => void client.saveBotRules({ [each.name]: event.target.value }).then(setRules, onError)}
              >
                {each.options.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <p className={row}>
            <span>Move money, delete data, change secrets</span>
            <span className="ml-auto shrink-0 rounded-radius-full bg-warn-bg px-space-2 text-ui-meta font-semibold">Never</span>
          </p>
        </div>
        <p className="text-ui-meta text-ink-2">It never approves its own requests. Work that needs you waits until you answer.</p>
      </section>
    </div>
  );
}
