import { type AgentSettings, maxThreadsAtOnce } from "@tandem/core";
import { useEffect, useState } from "react";
import type { Client, RuntimeChoice } from "./api.ts";
import { BrandMark, Toggle } from "./parts.tsx";
import { useProviders } from "./useProviders.ts";

const row = "flex min-h-[52px] items-center gap-space-3 px-space-3 py-space-2 [&+&]:border-t [&+&]:border-line";

const kinds = [["code", "Code"], ["research", "Research"]] as const;

/** What makes pictures, speech and clips. Each has one maker for now, so there is nothing to choose; a key is its only setting. */
const media = [["Images", "OpenAI images", "openai"], ["Voice", "ElevenLabs", "elevenlabs"], ["Video", "macOS converter", null]] as const;

/** How the coordinator plans and hands work to threads. */
export function Agents({ client, onError }: { client: Client; onError(cause: unknown): void }) {
  const [settings, setSettings] = useState<AgentSettings>();
  const [model, setModel] = useState("");
  useEffect(() => {
    client.agents().then(setSettings, onError);
    client.model().then((found) => setModel(found.model), onError);
  }, [client, onError]);
  const [everyone] = useProviders(client, onError, true);
  // Models to route to come from the chat providers only; the voice provider is listed under media.
  const providers = everyone.filter((provider) => !provider.voice);
  const [runtimes, setRuntimes] = useState<RuntimeChoice[]>([]);
  useEffect(() => void client.runtimes().then(setRuntimes, onError), [client, onError]);
  const installed = runtimes.filter((each) => each.installed);
  const names = [
    ...installed.map((each) => each.name),
    ...providers.flatMap((provider) => provider.check?.models.map((each) => `${provider.id}:${each.id}`) ?? []),
  ];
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
            <span className="text-ui-meta text-ink-2">Plans, briefs threads and checks their work. A model with your key, or an installed agent with its own sign-in. With no key, the first agent found is used.</span>
          </div>
          <span className="ml-auto flex shrink-0 items-center gap-space-1">
            {!settings.coordinator && <BrandMark model={model} />}
            <select
              aria-label="Model"
              className="max-w-[260px] rounded-radius-md border border-line bg-surface px-space-2"
              value={settings.coordinator ? `agent:${settings.coordinator}` : model}
              onChange={(event) => {
                const [kind, ...rest] = event.target.value.split(":");
                void save(kind === "agent" ? { coordinator: rest.join(":") } : { model: event.target.value, coordinator: "" });
              }}
            >
              {/* One that was set stays listed after it is taken out, so the select does not show another. */}
              {settings.coordinator && !installed.some((each) => each.id === settings.coordinator) && (
                <option value={`agent:${settings.coordinator}`}>{settings.coordinator} (not installed)</option>
              )}
              {installed.length > 0 && (
                <optgroup label="Agents">
                  {installed.map((each) => (
                    <option key={each.id} value={`agent:${each.id}`}>
                      {each.name}
                    </option>
                  ))}
                </optgroup>
              )}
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
        <div className={row}>
          <span className="mr-auto">Check changes with a Verifier</span>
          <Toggle label="Check changes with a Verifier" on={settings.verify === true} onChange={(verify) => void save({ verify })} />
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
      <h3 className="mt-space-3 text-ui-label text-ink-2">Routing by task</h3>
      <div className="flex flex-col rounded-radius-ml border border-line">
        {kinds.map(([kind, label]) => {
          const rule = settings.routing?.[kind];
          const set = (to: string, then: string) => {
            const routing = { ...settings.routing };
            if (to) routing[kind] = { to, ...(then ? { then } : {}) };
            else delete routing[kind];
            void save({ routing });
          };
          const choice = (name: string, value: string, none: string, onChoose: (value: string) => void, disabled = false) => (
            <select aria-label={name} value={value} disabled={disabled} onChange={(event) => onChoose(event.target.value)} className="max-w-[200px] min-w-0 rounded-radius-md border border-line bg-surface px-space-2 disabled:text-ink-2">
              <option value="">{none}</option>
              {/* A saved choice stays listed while its provider cannot be asked. */}
              {value && !names.includes(value) && <option value={value}>{value}</option>}
              <optgroup label="Agents">
                {installed.map((each) => (
                  <option key={each.id}>{each.name}</option>
                ))}
              </optgroup>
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
          );
          return (
            <div key={kind} className={row}>
              <span className="mr-auto">{label}</span>
              {choice(label, rule?.to ?? "", "Coordinator's model", (to) => set(to, rule?.then ?? ""))}
              <span className="text-ui-meta text-ink-2">then</span>
              {choice(`${label}, then`, rule?.then ?? "", "None", (then) => set(rule!.to, then), !rule)}
            </div>
          );
        })}
        {media.map(([label, uses, provider]) => {
          const ready = provider === null || everyone.find((each) => each.id === provider)?.key != null;
          return (
            <div key={label} className={row}>
              <span className="mr-auto">{label}</span>
              <span>{uses}</span>
              <span className="text-ui-meta text-ink-2">{ready ? "Ready" : "Add a key under Providers"}</span>
            </div>
          );
        })}
        <div className={row}>
          <span className="mr-auto">Use the fallback when quota runs low</span>
          <Toggle label="Use the fallback when quota runs low" on={settings.useFallback !== false} onChange={(useFallback) => void save({ useFallback })} />
        </div>
      </div>
      <p className="text-ui-meta text-ink-2">A runtime or model chosen under a message wins over routing. Providers are compared only when you ask.</p>
    </div>
  );
}
