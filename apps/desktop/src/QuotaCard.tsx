import type { Quota } from "@tandem/core";
import { CirclePause } from "@wonderblok/icons/react";
import { useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { QuotaBar } from "./QuotaBar.tsx";
import { filled, openWindows, resetText, usedText, windowName } from "./windows.ts";

type Props = { client: Client; agent: string; current: boolean; onContinue(): void; onError(cause: unknown): void };

/** Shown where a thread waited for an agent's plan window. */
export function QuotaCard({ client, agent, current, onContinue, onError }: Props) {
  const [quota, setQuota] = useState<Quota>();
  const [waiting, setWaiting] = useState(false);
  useEffect(() => void client.quota().then(setQuota, onError), [client, onError]);
  const window = quota && openWindows(quota.windows, agent)[0];
  const goOn = () => client.continueQuota(agent).then(onContinue, onError);
  return (
    <section aria-label="Quota guard" className="flex flex-col gap-space-2 rounded-radius-ml bg-warn-bg p-space-3">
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
      {quota && !window && <p>The window has reset. Send a message to go on.</p>}
      {current && window && (waiting ? (
        <p className="text-ui-meta text-ink-2">Send a message after it resets to go on.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-space-2">
          <button type="button" onClick={() => setWaiting(true)} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3">
            Wait until it resets
          </button>
          {/* A used-up plan refuses the next call anyway. */}
          {!window.blocked && (
            <button type="button" onClick={() => void goOn()} className="h-[28px] px-space-2">
              Keep going
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
