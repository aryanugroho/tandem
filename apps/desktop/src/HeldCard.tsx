import type { Spend } from "@tandem/core";
import { CirclePause } from "@wonderblok/icons/react";
import { useEffect, useState } from "react";
import type { Client } from "./api.ts";

type Props = {
  client: Client;
  /** The last thing in the conversation, with nothing running: only then do its buttons make sense. */
  current: boolean;
  onContinue(): void;
  onLimit(): void;
  onError(cause: unknown): void;
};

/** Shown where a run stopped at the daily limit. */
export function HeldCard({ client, current, onContinue, onLimit, onError }: Props) {
  const [spend, setSpend] = useState<Spend>();
  const [waiting, setWaiting] = useState(false);
  useEffect(() => void client.spend().then(setSpend, onError), [client, onError]);
  const allow = () => client.allowSpend().then(onContinue, onError);
  return (
    <section aria-label="Held back" className="flex flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-3">
      <p className="flex items-center gap-space-2 text-ui-strong">
        <CirclePause size={14} className="text-warn" aria-hidden="true" />
        Held back by the spend limit
      </p>
      {current && spend && (
        <p>
          Today's API spend is ${spend.spentUsd.toFixed(2)} of your ${spend.limitUsd.toFixed(2)} limit. Nothing more is spent until you say so.
        </p>
      )}
      {current && (waiting ? (
        <p className="text-ui-meta text-ink-2">The limit starts again tomorrow. Send a message then to go on.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-space-2">
          <button type="button" onClick={() => void allow()} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-on-primary">
            Allow $1 more today
          </button>
          <button type="button" onClick={onLimit} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3">
            Change the limit…
          </button>
          <button type="button" onClick={() => setWaiting(true)} className="h-[28px] px-space-2">
            Wait until tomorrow
          </button>
        </div>
      ))}
    </section>
  );
}
