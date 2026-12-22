import type { ProviderInfo, Quota, Spend } from "@tandem/core";
import { Gauge } from "@wonderblok/icons/react";
import { useEffect, useState } from "react";
import type { Client, RuntimeChoice } from "./api.ts";
import { useDismiss } from "./parts.tsx";
import { QuotaBar } from "./QuotaBar.tsx";
import { filled, openWindows, resetText, usedText, windowName } from "./windows.ts";

type Props = {
  client: Client;
  quota: Quota | undefined;
  runtimes: RuntimeChoice[];
  onRefresh(): void;
  onProviders(): void;
  onError(cause: unknown): void;
};

const line = "flex items-baseline gap-space-2";
const meta = "text-ui-meta text-ink-2";

export function QuotaMonitor({ client, quota, runtimes, onRefresh, onProviders, onError }: Props) {
  const [shown, setShown] = useState(false);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [spend, setSpend] = useState<Spend>();
  const box = useDismiss<HTMLDivElement>(shown, () => setShown(false));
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
  const toggle = () => {
    if (!shown) read();
    setShown(!shown);
  };
  // The popover is fixed, so the sidebar's own scrolling does not clip it.
  return (
    <div ref={box}>
      <button type="button" aria-label="Quota" aria-expanded={shown} onClick={toggle} className="flex size-[28px] items-center justify-center rounded-radius-md text-ink-2 hover:bg-surface">
        <Gauge size={14} aria-hidden="true" />
      </button>
      {shown && quota && (
        <section aria-label="Quota" className="fixed bottom-[52px] left-space-2 z-10 flex w-[320px] flex-col gap-space-3 rounded-radius-ml border border-line bg-surface p-space-3 shadow-lg">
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
