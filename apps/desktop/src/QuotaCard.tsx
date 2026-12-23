import type { Quota } from "@tandem/core";
import { CirclePause } from "@wonderblok/icons/react";
import { useCallback, useEffect, useState } from "react";
import type { Client, RuntimeChoice } from "./api.ts";
import { Toggle } from "./parts.tsx";
import { QuotaBar } from "./QuotaBar.tsx";
import { filled, openWindows, resetText, usedText, windowName } from "./windows.ts";

type Props = {
  client: Client;
  agent: string;
  runtimes: RuntimeChoice[];
  current: boolean;
  onContinue(): void;
  /** `runtime` is an outside agent's id, or "" for Tandem's own. */
  onSwitch(runtime: string): void;
  onError(cause: unknown): void;
};

/** Where the work can go: outside agents with plan left, the most first, then Tandem's own on a key. */
function choices(quota: Quota, runtimes: RuntimeChoice[], held: string) {
  const outside = runtimes
    .filter((each) => each.installed && !each.signedOut && each.name !== held)
    .map((each) => {
      const window = openWindows(quota.windows, each.name)[0];
      return { id: each.id, name: each.name, used: window ? filled(window) : 0, note: window ? `${windowName(window)} ${usedText(window)}` : "usage not known" };
    })
    .filter((each) => each.used < 0.95)
    .sort((a, b) => a.used - b.used);
  return [...outside, { id: "", name: "Tandem's own agent", note: "billed per use on your API key" }];
}

/** Shown where a thread waited for an agent's plan window. */
export function QuotaCard({ client, agent, runtimes, current, onContinue, onSwitch, onError }: Props) {
  const [quota, setQuota] = useState<Quota>();
  const [waiting, setWaiting] = useState(false);
  const [picked, setPicked] = useState<string>();
  const read = useCallback(() => void client.quota().then(setQuota, onError), [client, onError]);
  useEffect(read, [read]);
  const window = quota && openWindows(quota.windows, agent)[0];
  const goOn = () => client.continueQuota(agent).then(onContinue, onError);
  const options = window ? choices(quota, runtimes, agent) : [];
  const chosen = options.find((each) => each.id === picked) ?? options[0];
  return (
    <section aria-label="Quota guard" className="flex flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-3">
      <p className="flex items-center gap-space-2 text-ui-strong">
        <CirclePause size={14} className="text-warn" aria-hidden="true" />
        Held back: {agent}'s usage window
        {window && <span className="ml-auto text-ui-meta font-normal text-ink-2">{resetText(window.resetsAt)}</span>}
      </p>
      {window && (
        <>
          <QuotaBar used={filled(window)} warn />
          <p>
            The {windowName(window)} is {usedText(window)}.
          </p>
        </>
      )}
      {quota && !window && <p>The window has reset. Send a message to try again.</p>}
      {current && chosen && (
        <>
          <p className="text-ui-meta text-ink-2">Another agent can go on now, in a new session. It gets the brief, the notes so far and the thread's changes.</p>
          {options.map((each) => (
            <label key={each.id} className="flex items-center gap-space-2 rounded-radius-md border border-line bg-surface px-space-3 py-space-2">
              <input type="radio" name={`switch-${agent}`} checked={each === chosen} onChange={() => setPicked(each.id)} />
              <span className="flex flex-col">
                <span>{each.name}</span>
                <span className="text-ui-meta text-ink-2">{each.note}</span>
              </span>
            </label>
          ))}
          <div className="flex flex-wrap items-center gap-space-2">
            <button type="button" onClick={() => onSwitch(chosen.id)} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-on-primary">
              Continue on {chosen.name}
            </button>
            <button type="button" onClick={() => setWaiting(true)} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3">
              Wait until it resets
            </button>
            <button type="button" onClick={() => void goOn()} className="h-[28px] px-space-2">
              {window!.blocked ? "Try anyway" : "Keep going"}
            </button>
          </div>
          {waiting && <p className="text-ui-meta text-ink-2">Send a message after it resets to go on.</p>}
          <div className="flex items-center gap-space-2 text-ui-meta text-ink-2">
            <Toggle
              label="Next time switch on my own and tell me"
              on={quota!.atLimit === "switch"}
              onChange={(on) => void client.savePermissions({ atLimit: on ? "switch" : "pause" }).then(read, onError)}
            />
            Next time switch on my own and tell me
          </div>
        </>
      )}
    </section>
  );
}
