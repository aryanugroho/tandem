import type { PermissionSettings } from "@tandem/core";
import { ChevronRight } from "@wonderblok/icons/react";
import { useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { Toggle } from "./parts.tsx";

const row = "flex min-h-[50px] items-center gap-space-3 px-space-3 py-space-2 [&+&]:border-t [&+&]:border-line";
const control = "ml-auto shrink-0 rounded-radius-md border border-line bg-surface px-space-2";

const ask = ["ask", "Ask each time"] as const;
const rows = [
  { name: "trustedWrites", label: "Write in trusted folders", about: "Your storage folder and folders you trust", options: [["allow", "Allow"], ask] },
  { name: "outsideWrites", label: "Write anywhere else", options: [ask, ["never", "Never"]] },
  { name: "commands", label: "Run commands", options: [ask, ["never", "Never"]] },
  { name: "network", label: "Network", about: "A command that reaches another machine", options: [ask, ["never", "Never"]] },
  { name: "manyThreads", label: "Start more than 3 threads at once", options: [["ask", "Ask first"], ["allow", "Allow"]] },
] as const;

type Props = { client: Client; onRules(): void; onError(cause: unknown): void };

export function Permissions({ client, onRules, onError }: Props) {
  const [settings, setSettings] = useState<PermissionSettings>();
  const [rules, setRules] = useState(0);
  const [limit, setLimit] = useState("");
  const show = (next: PermissionSettings) => {
    setSettings(next);
    setLimit(next.dailyLimitUsd > 0 ? next.dailyLimitUsd.toFixed(2) : "");
  };
  useEffect(() => {
    client.permissions().then(show, onError);
    client.rules().then((found) => setRules(found.length), onError);
  }, [client, onError]);
  const save = (change: Partial<PermissionSettings>) => client.savePermissions(change).then(show, onError);
  const saveLimit = () => {
    const usd = Number(limit);
    if (limit.trim() === "" || usd === settings!.dailyLimitUsd) return show(settings!);
    void save({ dailyLimitUsd: usd });
  };
  if (!settings) return null;
  return (
    <div className="flex flex-col gap-space-5">
      <section className="flex flex-col gap-space-2">
        <div className="flex items-center">
          <h3 className="text-ui-label text-ink-2">Permissions</h3>
          <button type="button" onClick={onRules} className="ml-auto flex items-center gap-space-1 text-ui-meta text-accent">
            {rules} saved {rules === 1 ? "rule" : "rules"}
            <ChevronRight size={12} aria-hidden="true" />
          </button>
        </div>
        <div className="flex flex-col rounded-radius-ml border border-line bg-surface">
          {rows.map((each) => (
            <label key={each.name} className={row}>
              <span className="flex flex-col">
                <span>{each.label}</span>
                {"about" in each && <span className="text-ui-meta text-ink-2">{each.about}</span>}
              </span>
              <select aria-label={each.label} className={control} value={settings[each.name]} onChange={(event) => void save({ [each.name]: event.target.value })}>
                {each.options.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <p className="text-ui-meta text-ink-2">These cover Tandem's own tools. Outside agents bring their own, held by their sandbox.</p>
      </section>
      <section className="flex flex-col gap-space-2">
        <h3 className="text-ui-label text-ink-2">Quota guard</h3>
        <div className="flex flex-col rounded-radius-ml border border-line bg-surface">
          <label className={row}>
            <span className="flex flex-col">
              <span>Warn me at</span>
              <span className="text-ui-meta text-ink-2">Of a plan window, where the agent reports it</span>
            </span>
            <select aria-label="Warn me at" className={control} value={settings.warnAt} onChange={(event) => void save({ warnAt: Number(event.target.value) as 70 | 80 | 90 })}>
              {[70, 80, 90].map((percent) => (
                <option key={percent} value={percent}>
                  {percent}%
                </option>
              ))}
            </select>
          </label>
          <label className={row}>
            <span className="flex flex-col">
              <span>When a window is almost out</span>
              <span className="text-ui-meta text-ink-2">At 95%, a thread waits between two steps</span>
            </span>
            <select aria-label="When a window is almost out" className={control} value={settings.atLimit} onChange={(event) => void save({ atLimit: event.target.value as "pause" | "continue" | "switch" })}>
              <option value="pause">Pause until it resets</option>
              <option value="continue">Keep going</option>
              <option value="switch">Switch to another agent and tell me</option>
            </select>
          </label>
        </div>
      </section>
      <section className="flex flex-col gap-space-2">
        <h3 className="text-ui-label text-ink-2">Spend limit</h3>
        <div className="flex flex-col rounded-radius-ml border border-line bg-surface">
          <div className={row}>
            <span className="mr-auto flex flex-col">
              <span>Limit spend on API keys</span>
              <span className="text-ui-meta text-ink-2">Counts Claude models, whose prices Tandem knows. Other providers are not counted yet.</span>
            </span>
            <Toggle label="Limit spend on API keys" on={settings.limitSpend} disabled={!settings.limitSpend && !(settings.dailyLimitUsd > 0)} onChange={(limitSpend) => void save({ limitSpend })} />
          </div>
          <label className={row}>
            <span>Daily limit, all projects ($)</span>
            <input
              type="number"
              min="0"
              step="0.5"
              aria-label="Daily limit in dollars"
              value={limit}
              onChange={(event) => setLimit(event.target.value)}
              onBlur={saveLimit}
              onKeyDown={(event) => event.key === "Enter" && saveLimit()}
              className={`${control} w-[96px]`}
            />
          </label>
        </div>
        <p className="text-ui-meta text-ink-2">Off until you set an amount and turn it on.</p>
      </section>
    </div>
  );
}
