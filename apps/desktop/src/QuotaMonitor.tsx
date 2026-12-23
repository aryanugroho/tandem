import type { ProviderInfo, Quota, Spend } from "@tandem/core";
import { Gauge } from "@wonderblok/icons/react";
import { type MouseEvent, useEffect, useState } from "react";
import type { Client, RuntimeChoice } from "./api.ts";
import { makers } from "./Agents.tsx";
import { BrandMark, useDismiss } from "./parts.tsx";
import { QuotaBar } from "./QuotaBar.tsx";
import { filled, openWindows, resetText, usedText, windowName } from "./windows.ts";

type Props = {
  client: Client;
  quota: Quota | undefined;
  runtimes: RuntimeChoice[];
  /** Shows how full each agent's fullest window is, instead of a gauge alone. */
  card: boolean;
  onRefresh(): void;
  onProviders(): void;
  onError(cause: unknown): void;
};

const line = "flex items-baseline gap-space-2";
const meta = "text-ui-meta text-ink-2";

/** The installed agents that said how much of their plan is used, each with its fullest window. */
export const planWindows = (quota: Quota | undefined, runtimes: RuntimeChoice[]) =>
  runtimes.flatMap((runtime) => {
    const window = quota && runtime.installed && openWindows(quota.windows, runtime.name)[0];
    return window ? [{ runtime, window }] : [];
  });

export function QuotaMonitor({ client, quota, runtimes, card, onRefresh, onProviders, onError }: Props) {
  // How far from the bottom of the window it opens: just above its button.
  const [shown, setShown] = useState<number | false>(false);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [spend, setSpend] = useState<Spend>();
  const box = useDismiss<HTMLDivElement>(shown !== false, () => setShown(false));
  const read = () => {
    onRefresh();
    client.providers().then(setProviders, onError);
    client.spend().then(setSpend, onError);
  };
  useEffect(() => {
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setShown(false);
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  const toggle = (event: MouseEvent<HTMLElement>) => {
    if (shown !== false) return setShown(false);
    read();
    setShown(window.innerHeight - event.currentTarget.getBoundingClientRect().top + 8);
  };
  // The popover is fixed, so the sidebar's own scrolling does not clip it.
  return (
    <div ref={box}>
      {card ? (
        <button type="button" aria-label="Quota" aria-expanded={shown !== false} onClick={toggle} className="flex w-full flex-col gap-space-3 rounded-radius-ml border border-line p-space-3 text-left hover:bg-bg">
          {planWindows(quota, runtimes).map(({ runtime, window }) => (
            <span key={runtime.id} className="flex flex-col gap-space-1">
              <span className="flex items-center gap-space-2 text-ui-small">
                <BrandMark model={`${makers[runtime.id]}:`} />
                <span className="truncate">{runtime.name}</span>
                <span className={`ml-auto shrink-0 ${meta}`}>{[window.blocked || window.used === null ? usedText(window) : `${Math.round(window.used * 100)}%`, resetText(window.resetsAt)].filter(Boolean).join(" · ")}</span>
              </span>
              <QuotaBar used={filled(window)} warn={filled(window) * 100 >= quota!.warnAt} />
            </span>
          ))}
        </button>
      ) : (
        <button type="button" aria-label="Quota" aria-expanded={shown !== false} onClick={toggle} className="flex size-[28px] items-center justify-center rounded-radius-md text-ink-2 hover:bg-bg">
          <Gauge size={14} aria-hidden="true" />
        </button>
      )}
      {shown !== false && quota && (
        <section aria-label="Quota" style={{ bottom: shown }} className="fixed left-space-2 z-10 flex w-[320px] flex-col gap-space-3 rounded-radius-ml border border-line bg-surface p-space-3 shadow-lg">
          <div className={line}>
            <h2 className="text-ui-heading">Quota</h2>
            <button type="button" onClick={read} className="ml-auto text-ui-meta text-accent">
              Refresh
            </button>
          </div>
          {runtimes
            .filter((runtime) => runtime.installed)
            .map((runtime) => {
              const windows = openWindows(quota.windows, runtime.name);
              return (
                <div key={runtime.id} className="flex flex-col gap-space-1">
                  <p className={line}>
                    <span className="text-ui-strong">{runtime.name}</span>
                    <span className={meta}>Plan</span>
                    {!windows.length && <span className={`ml-auto ${meta}`}>{runtime.id === "claude" ? "No reading yet, it comes with its first thread" : "Does not report its plan"}</span>}
                  </p>
                  {windows.map((window) => (
                    <div key={window.kind} className="flex flex-col gap-space-1">
                      <p className={`${line} ${meta}`}>
                        {windowName(window)} · {resetText(window.resetsAt)}
                        <span className="ml-auto">{usedText(window)}</span>
                      </p>
                      <QuotaBar used={filled(window)} warn={filled(window) * 100 >= quota.warnAt} />
                    </div>
                  ))}
                </div>
              );
            })}
          {providers
            .filter((provider) => !provider.voice && (provider.local || provider.key !== null))
            .map((provider) => (
              <p key={provider.id} className={line}>
                <span className="text-ui-strong">{provider.name}</span>
                <span className={meta}>{provider.local ? "Local" : "API"}</span>
                <span className={`ml-auto ${meta}`}>
                  {provider.local
                    ? "no limit"
                    : provider.id === "anthropic" && spend
                      ? `$${spend.spentUsd.toFixed(2)} today (estimated)`
                      : "billed per use, not counted"}
                </span>
              </p>
            ))}
          <label className="flex items-center gap-space-2 border-t border-line pt-space-3">
            When one runs out
            <select
              aria-label="When one runs out"
              className="ml-auto rounded-radius-md border border-line bg-surface px-space-2"
              value={quota.atLimit}
              onChange={(event) => void client.savePermissions({ atLimit: event.target.value as Quota["atLimit"] }).then(onRefresh, onError)}
            >
              <option value="pause">Pause until it resets</option>
              <option value="continue">Keep going</option>
              <option value="switch">Switch agent and tell me</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => {
              setShown(false);
              onProviders();
            }}
            className="self-start text-accent"
          >
            Open Providers
          </button>
        </section>
      )}
    </div>
  );
}
