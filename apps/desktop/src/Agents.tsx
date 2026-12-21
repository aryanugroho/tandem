import { type AgentSettings, type MediaChoices, maxThreadsAtOnce, recommendedMedia } from "@tandem/core";
import { useEffect, useState } from "react";
import type { Client, RuntimeChoice } from "./api.ts";
import { Combo, type ComboGroup } from "./Combo.tsx";
import { Toggle } from "./parts.tsx";
import { useProviders } from "./useProviders.ts";

const row = "flex min-h-[52px] items-center gap-space-3 px-space-3 py-space-2 [&+&]:border-t [&+&]:border-line";

const kinds = [["code", "Code"], ["research", "Research"]] as const;

/** What makes pictures, speech and clips, and the key each needs. What is recommended is a suggestion; the user can name another. */
const media = [["Images", "OpenAI images", "openai", "image"], ["Voice", "ElevenLabs", "elevenlabs", "voice"]] as const;

/** Whose mark an outside agent shows: the maker of its models. */
const makers: Record<string, string> = { claude: "anthropic", codex: "openai", gemini: "google", agy: "google" };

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
  // The models ElevenLabs can speak with, once its key is saved.
  const [speech, setSpeech] = useState<{ id: string; name: string }[]>([]);
  const voiceKey = everyone.find((each) => each.id === "elevenlabs")?.key != null;
  useEffect(() => {
    if (voiceKey) void client.speechModels().then(({ models }) => setSpeech(models), onError);
  }, [client, voiceKey, onError]);
  /** The choices under each maker: every installed agent with the models it offers, then each provider's models. Each place names its own. */
  const groups = (agentValue: (id: string, name: string, model?: string) => string, own: string): ComboGroup[] => [
    ...installed.map((each) => ({
      key: each.id,
      label: each.name,
      ...(makers[each.id] ? { mark: makers[each.id]! } : {}),
      options: [{ value: agentValue(each.id, each.name), label: own }, ...(offers[each.id] ?? []).map((offered) => ({ value: agentValue(each.id, each.name, offered.id), label: offered.name }))],
    })),
    ...providers.map((provider) => ({
      key: provider.id,
      label: provider.name,
      mark: provider.id,
      options: (provider.check?.models ?? []).map((each) => ({ value: `${provider.id}:${each.id}`, label: each.name })),
    })),
  ];
  const save = (change: Partial<AgentSettings>) =>
    client.saveAgents(change).then((saved) => {
      setSettings(saved);
      if (saved.model) setModel(saved.model);
    }, onError);
  // What OpenAI says can make pictures, and what ElevenLabs says can speak: only what the maker lists is offered, besides the recommended one.
  const imageGroups: ComboGroup[] = [{ key: "openai", label: "OpenAI", mark: "openai", options: (providers.find((each) => each.id === "openai")?.check?.models ?? []).filter((each) => /image|dall-e/i.test(each.id)).map((each) => ({ value: each.id, label: each.name })) }];
  const voiceGroups: ComboGroup[] = [{ key: "elevenlabs", label: "ElevenLabs", mark: "elevenlabs", options: speech.map((each) => ({ value: each.id, label: each.name })) }];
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
          <Combo
            label="Model"
            className="ml-auto w-[260px] shrink-0"
            value={settings.coordinator ? `agent:${settings.coordinator}${settings.coordinatorModel ? `:${settings.coordinatorModel}` : ""}` : model}
            // One that was set stays listed after it is taken out, so the choice does not show another.
            first={settings.coordinator && !installed.some((each) => each.id === settings.coordinator) ? [{ value: `agent:${settings.coordinator}${settings.coordinatorModel ? `:${settings.coordinatorModel}` : ""}`, label: `${settings.coordinator} (not installed)` }] : settings.coordinator && settings.coordinatorModel && !(offers[settings.coordinator] ?? []).some((each) => each.id === settings.coordinatorModel) ? [{ value: `agent:${settings.coordinator}:${settings.coordinatorModel}`, label: `${installed.find((each) => each.id === settings.coordinator)!.name} · ${settings.coordinatorModel}` }] : []}
            groups={groups((id, _name, offered) => `agent:${id}${offered ? `:${offered}` : ""}`, "Its own default model")}
            onChange={(next) => {
              const [kind, id, ...rest] = next.split(":");
              void save(kind === "agent" ? { coordinator: id!, coordinatorModel: rest.join(":") } : { model: next, coordinator: "", coordinatorModel: "" });
            }}
          />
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
          // Each row keeps its own choice, and an agent's model is part of it: "Agent|model".
          const set = (which: "to" | "then", choice: string) => {
            const routing = { ...settings.routing };
            const next = { to: rule?.to ?? "", then: rule?.then ?? "", [which]: choice };
            if (next.to) routing[kind] = { to: next.to, ...(next.then ? { then: next.then } : {}) };
            else delete routing[kind];
            void save({ routing });
          };
          const choice = (name: string, which: "to" | "then", value: string, none: string, disabled = false) => (
            <Combo
              label={name}
              className="w-[200px] min-w-0"
              value={value}
              disabled={disabled}
              first={[{ value: "", label: none }]}
              groups={groups((_id, agent, offered) => (offered ? `${agent}|${offered}` : agent), "Its own default model")}
              onChange={(next) => set(which, next)}
            />
          );
          return (
            <div key={kind} className={row}>
              <span className="mr-auto">{label}</span>
              {choice(label, "to", rule?.to ?? "", "Coordinator's model")}
              <span className="text-ui-meta text-ink-2">then</span>
              {choice(`${label}, then`, "then", rule?.then ?? "", "None", !rule)}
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
              {/* The recommended one is used until another is chosen; any other name the maker accepts can be typed. */}
              <Combo
                label={`${label} model`}
                className="w-[240px] shrink-0"
                value={chosen ?? ""}
                first={[{ value: "", label: recommendedMedia[kind], note: "Recommended" }]}
                groups={kind === "image" ? imageGroups : voiceGroups}
                custom="Other model name"
                onChange={(next) => void save({ media: { ...settings.media, [kind]: next || undefined } as MediaChoices })}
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
