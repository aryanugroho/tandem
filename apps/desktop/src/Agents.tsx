import { type AgentSettings, type MediaChoices, maxThreadsAtOnce, recommendedMedia } from "@tandem/core";
import { useEffect, useState } from "react";
import type { Client, RuntimeChoice } from "./api.ts";
import { BrandMark, Toggle } from "./parts.tsx";
import { useProviders } from "./useProviders.ts";

const row = "flex min-h-[52px] items-center gap-space-3 px-space-3 py-space-2 [&+&]:border-t [&+&]:border-line";

const kinds = [["code", "Code"], ["research", "Research"]] as const;

/** What makes pictures, speech and clips, and the key each needs. What is recommended is a suggestion; the user can name another. */
const media = [["Images", "OpenAI images", "openai", "image"], ["Voice", "ElevenLabs", "elevenlabs", "voice"]] as const;

/** A model chosen for one agent, or none to go back to its own. */
function withModel(models: Record<string, string> | undefined, id: string, model: string): Record<string, string> {
  const next = { ...models };
  if (model) next[id] = model;
  else delete next[id];
  return next;
}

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
  // What each installed agent says it can run, asked of the agent itself.
  const [offers, setOffers] = useState<Record<string, { id: string; name: string }[]>>({});
  const [cannot, setCannot] = useState<Record<string, string>>({});
  const installedIds = installed.map((each) => each.id).join(",");
  useEffect(() => {
    for (const id of installedIds ? installedIds.split(",") : []) {
      void client.runtimeModels(id).then(({ models, error }) => {
        setOffers((now) => ({ ...now, [id]: models }));
        setCannot((now) => ({ ...now, [id]: error ?? "" }));
      }, onError);
    }
  }, [client, installedIds, onError]);
  const names = [
    ...installed.flatMap((each) => [each.name, ...(offers[each.id] ?? []).map((offered) => `${each.name}|${offered.id}`)]),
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
              value={settings.coordinator ? `agent:${settings.coordinator}${settings.models?.[settings.coordinator] ? `:${settings.models[settings.coordinator]}` : ""}` : model}
              onChange={(event) => {
                const [kind, id, ...rest] = event.target.value.split(":");
                void save(kind === "agent" ? { coordinator: id!, models: withModel(settings.models, id!, rest.join(":")) } : { model: event.target.value, coordinator: "" });
              }}
            >
              {/* One that was set stays listed after it is taken out, so the select does not show another. */}
              {settings.coordinator && !installed.some((each) => each.id === settings.coordinator) && (
                <option value={`agent:${settings.coordinator}${settings.models?.[settings.coordinator] ? `:${settings.models[settings.coordinator]}` : ""}`}>{settings.coordinator} (not installed)</option>
              )}
              {installed.map((each) => (
                <optgroup key={each.id} label={each.name}>
                  <option value={`agent:${each.id}`}>Its own default model</option>
                  {/* A model chosen for an agent stays listed while the agent cannot be asked. */}
                  {settings.models?.[each.id] && !(offers[each.id] ?? []).some((offered) => offered.id === settings.models?.[each.id]) && (
                    <option value={`agent:${each.id}:${settings.models[each.id]}`}>{settings.models[each.id]}</option>
                  )}
                  {(offers[each.id] ?? []).map((offered) => (
                    <option key={offered.id} value={`agent:${each.id}:${offered.id}`}>
                      {offered.name}
                    </option>
                  ))}
                </optgroup>
              ))}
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
        {installed.filter((each) => cannot[each.id]).map((each) => (
          <div key={each.id} role="note" className={`${row} text-ui-meta text-ink-2`}>
            <span className="selectable break-all">
              {each.name} did not list its models: {cannot[each.id]}. Sign it in once for Tandem, in Terminal: <span className="font-mono">{each.signIn}</span>
            </span>
          </div>
        ))}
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
          // An agent and a model of its own are one choice, "Agent|model"; the model is kept for the agent, wherever it is used.
          const split = (choice: string) => {
            const bar = choice.indexOf("|");
            return bar < 0 ? { name: choice, model: "" } : { name: choice.slice(0, bar), model: choice.slice(bar + 1) };
          };
          const set = (which: "to" | "then", choice: string) => {
            const routing = { ...settings.routing };
            const { name, model: chosen } = split(choice);
            const next = { to: rule?.to ?? "", then: rule?.then ?? "", [which]: name };
            if (next.to) routing[kind] = { to: next.to, ...(next.then ? { then: next.then } : {}) };
            else delete routing[kind];
            // Only the agent just chosen has its model changed.
            const agent = installed.find((each) => each.name === name);
            void save(agent ? { routing, models: withModel(settings.models, agent.id, chosen) } : { routing });
          };
          const shown = (value: string) => {
            const agent = installed.find((each) => each.name === value);
            const chosen = agent && settings.models?.[agent.id];
            return chosen ? `${value}|${chosen}` : value;
          };
          const choice = (name: string, value: string, none: string, onChoose: (value: string) => void, disabled = false) => (
            <select aria-label={name} value={shown(value)} disabled={disabled} onChange={(event) => onChoose(event.target.value)} className="max-w-[200px] min-w-0 rounded-radius-md border border-line bg-surface px-space-2 disabled:text-ink-2">
              <option value="">{none}</option>
              {/* A saved choice stays listed while its provider cannot be asked. */}
              {value && !names.includes(shown(value)) && <option value={shown(value)}>{shown(value)}</option>}
              {installed.map((each) => (
                <optgroup key={each.id} label={each.name}>
                  <option value={each.name}>{each.name}</option>
                  {(offers[each.id] ?? []).map((offered) => (
                    <option key={offered.id} value={`${each.name}|${offered.id}`}>
                      {offered.name}
                    </option>
                  ))}
                </optgroup>
              ))}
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
              {choice(label, rule?.to ?? "", "Coordinator's model", (to) => set("to", to))}
              <span className="text-ui-meta text-ink-2">then</span>
              {choice(`${label}, then`, rule?.then ?? "", "None", (then) => set("then", then), !rule)}
            </div>
          );
        })}
        {media.map(([label, uses, provider, kind]) => {
          const ready = everyone.find((each) => each.id === provider)?.key != null;
          const chosen = settings.media?.[kind];
          return (
            <div key={label} className={row}>
              <span className="mr-auto flex flex-col">
                <span>{label}</span>
                <span className="text-ui-meta text-ink-2">
                  {uses} · {ready ? "Ready" : "Add a key under Providers"}
                </span>
              </span>
              {/* Any model name the maker accepts; the recommended one is what is used until another is typed. */}
              <input
                aria-label={`${label} model`}
                className="w-[220px] rounded-radius-md border border-line bg-surface px-space-2"
                placeholder={`${recommendedMedia[kind]} (recommended)`}
                defaultValue={chosen ?? ""}
                onBlur={(event) => {
                  const value = event.target.value.trim();
                  if (value !== (chosen ?? "")) void save({ media: { ...settings.media, [kind]: value || undefined } as MediaChoices });
                }}
              />
            </div>
          );
        })}
        <label className={row}>
          <span className="mr-auto flex flex-col">
            <span>Video</span>
            <span className="text-ui-meta text-ink-2">macOS converter · always ready</span>
          </span>
          <select
            aria-label="Video size"
            className="rounded-radius-md border border-line bg-surface px-space-2"
            value={settings.media?.video ?? recommendedMedia.video}
            onChange={(event) => void save({ media: { ...settings.media, video: event.target.value as "720p" | "1080p" } })}
          >
            <option value="720p">720p</option>
            <option value="1080p">1080p (recommended)</option>
          </select>
        </label>
        <div className={row}>
          <span className="mr-auto">Use the fallback when quota runs low</span>
          <Toggle label="Use the fallback when quota runs low" on={settings.useFallback !== false} onChange={(useFallback) => void save({ useFallback })} />
        </div>
      </div>
      <p className="text-ui-meta text-ink-2">A runtime or model chosen under a message wins over routing. Providers are compared only when you ask.</p>
    </div>
  );
}
