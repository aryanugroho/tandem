import { type AgentSettings, maxThreadsAtOnce } from "@tandem/core";
import { useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { BrandMark, Toggle } from "./parts.tsx";
import { useProviders } from "./useProviders.ts";

const row = "flex min-h-[52px] items-center gap-space-3 px-space-3 py-space-2 [&+&]:border-t [&+&]:border-line";

/** How the coordinator plans and hands work to threads. */
export function Agents({ client, onError }: { client: Client; onError(cause: unknown): void }) {
  const [settings, setSettings] = useState<AgentSettings>();
  const [model, setModel] = useState("");
  useEffect(() => {
    client.agents().then(setSettings, onError);
    client.model().then((found) => setModel(found.model), onError);
  }, [client, onError]);
  const [providers] = useProviders(client, onError);
  const save = (change: Partial<AgentSettings>) =>
    client.saveAgents(change).then((saved) => {
      setSettings(saved);
      if (saved.model) setModel(saved.model);
    }, onError);
  if (!settings) return null;
  return (
    <div className="flex flex-col gap-space-2">
      <h3 className="text-ui-label text-ink-2">Coordinator</h3>
      <div className="flex flex-col rounded-radius-ml border border-line">
        <div className={row}>
          <div className="flex min-w-0 flex-col">
            <span>Model</span>
            <span className="text-ui-meta text-ink-2">Plans, briefs threads and checks their work</span>
          </div>
          <span className="ml-auto flex shrink-0 items-center gap-space-1">
            <BrandMark model={model} />
            <select aria-label="Model" className="max-w-[260px] rounded-radius-md border border-line bg-surface px-space-2" value={model} onChange={(event) => void save({ model: event.target.value })}>
              {/* The one in use stays listed while its provider is asked, or if it cannot answer. */}
              {!providers.some((provider) => provider.check?.models.some((each) => `${provider.id}:${each.id}` === model)) && (
                <option value={model}>{model}</option>
              )}
              {providers.map((provider) => (
                <optgroup key={provider.id} label={provider.name}>
                  {provider.check?.models.map((each) => (
                    <option key={each.id} value={`${provider.id}:${each.id}`}>
                      {each.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </span>
        </div>
        <div className={row}>
          <span className="mr-auto">Show a plan before starting threads</span>
          <Toggle label="Show a plan before starting threads" on={settings.showPlan} onChange={(showPlan) => void save({ showPlan })} />
        </div>
        <label className={row}>
          <span>Threads at once</span>
          <select
            className="ml-auto rounded-radius-md border border-line bg-surface px-space-2"
            value={settings.threads}
            onChange={(event) => void save({ threads: Number(event.target.value) })}
          >
            {Array.from({ length: maxThreadsAtOnce }, (_, index) => (
              <option key={index}>{index + 1}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-ui-meta text-ink-2">Threads that change files still run one at a time.</p>
    </div>
  );
}
