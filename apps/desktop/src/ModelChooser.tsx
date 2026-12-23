import { Check, Laptop, Settings2 } from "@wonderblok/icons/react";
import { useState } from "react";
import type { Client, RuntimeChoice } from "./api.ts";
import { ProviderMark } from "./Providers.tsx";
import { type ProviderRow, usable, useAgentModels, useProviders } from "./useProviders.ts";

type Props = {
  client: Client;
  /** The model the next message uses, as "provider:id". */
  chosen: string;
  /** What plans a message with nothing picked: "provider:id", or "agent:<id>[:<model>]". */
  coordinator: string;
  onChoose(model: string): void;
  /** The outside agents, and the one this message's threads run on ("" is Tandem's own). */
  runtimes: RuntimeChoice[];
  runtime: string;
  onRuntime(id: string): void;
  /** Where threads run now, and how to change it. */
  runsOn: string;
  onRunsOn(): void;
  onManage(): void;
  onError(cause: unknown): void;
};

const notes = [
  ["opus", "Best at planning and briefing threads"],
  ["sonnet", "Fast, good default for code threads"],
  ["haiku", "Cheapest, for simple lookups"],
] as const;

function summary(provider: ProviderRow) {
  if (!usable(provider)) return "no key";
  if (!provider.check) return "…";
  if (provider.check.status === "rejected") return "key rejected";
  if (provider.check.status !== "ok") return "unavailable";
  return provider.local ? "local" : String(provider.check.models.length);
}

/** Providers on the left, the chosen one's models on the right. */
export function ModelChooser({ client, chosen, coordinator, onChoose, runtimes, runtime, onRuntime, runsOn, onRunsOn, onManage, onError }: Props) {
  const [providers] = useProviders(client, onError);
  const [open, setOpen] = useState(runtime ? `agent:${runtime}` : chosen.split(":").slice(0, chosen.startsWith("agent:") ? 2 : 1).join(":"));
  const agent = runtimes.find((each) => `agent:${each.id}` === open);
  const shown = providers.find((provider) => provider.id === open);
  const found = useAgentModels(client, agent?.installed ? agent.id : "", onError);
  const offered = agent && found[agent.id];
  const models = agent ? (offered?.models ?? []) : (shown?.check?.models ?? []);
  return (
    <div role="dialog" aria-label="Model" className="absolute right-0 bottom-full z-10 mb-space-2 flex w-[520px] max-w-[calc(100vw-48px)] rounded-radius-ml border border-line bg-surface shadow-lg">
      <div className="flex w-[180px] shrink-0 flex-col gap-space-1 border-r border-line p-space-2">
        <p className="px-space-2 text-ui-meta text-ink-2">Provider</p>
        {providers.map((provider) => (
          <button
            key={provider.id}
            type="button"
            aria-pressed={provider.id === open}
            onClick={() => setOpen(provider.id)}
            className={`flex h-[28px] items-center gap-space-2 rounded-radius-md px-space-2 text-left ${provider.id === open ? "bg-bg font-semibold" : ""}`}
          >
            <ProviderMark id={provider.id} />
            {provider.name}
            <span className="ml-auto text-ui-meta text-ink-2">{summary(provider)}</span>
          </button>
        ))}
        {runtimes.length > 0 && <p className="mt-space-1 px-space-2 text-ui-meta text-ink-2">Agents</p>}
        {runtimes.map((each) => (
          <button
            key={each.id}
            type="button"
            aria-pressed={`agent:${each.id}` === open}
            onClick={() => setOpen(`agent:${each.id}`)}
            className={`flex h-[28px] items-center gap-space-2 rounded-radius-md px-space-2 text-left ${`agent:${each.id}` === open ? "bg-bg font-semibold" : ""}`}
          >
            <span className="truncate">{each.name}</span>
            <span className="ml-auto shrink-0 text-ui-meta text-ink-2">{each.id === runtime ? "in use" : each.installed ? "installed" : "not installed"}</span>
          </button>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-space-1 p-space-2">
        {agent ? (
          <>
            <p className="px-space-2 text-ui-meta text-ink-2">{agent.name} plans this message and runs its threads</p>
            {!agent.installed ? (
              <p className="px-space-2 text-ui-meta text-ink-2">Not installed. Install it under Providers, then it shows here.</p>
            ) : (
              !models.length && <p className="selectable px-space-2 text-ui-meta text-ink-2">{offered ? `It did not list its models: ${offered.error ?? "it listed none"}` : "Looking for models…"}</p>
            )}
          </>
        ) : (
          <p className="px-space-2 text-ui-meta text-ink-2">Model for this message</p>
        )}
        <ul className="flex max-h-[240px] flex-col overflow-y-auto">
          {models.map((model) => {
            const spec = `${open}:${model.id}`;
            const note = notes.find(([part]) => open === "anthropic" && model.id.includes(part))?.[1];
            return (
              <li key={model.id}>
                <button
                  type="button"
                  aria-pressed={spec === chosen}
                  onClick={() => onChoose(spec)}
                  className={`flex w-full items-center gap-space-2 rounded-radius-md p-space-2 text-left ${spec === chosen ? "bg-accent-bg" : "hover:bg-bg"}`}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{model.name}</span>
                    {note && <span className="text-ui-meta text-ink-2">{note}</span>}
                  </span>
                  {spec === coordinator && <span className="ml-auto shrink-0 text-ui-label text-accent">Coordinator</span>}
                  {spec === chosen && <Check size={14} className={`shrink-0 text-accent ${spec === coordinator ? "" : "ml-auto"}`} aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
        {agent?.installed && (
          <button type="button" onClick={() => onRuntime(agent.id === runtime ? "" : agent.id)} className="mx-space-2 h-[28px] self-start rounded-radius-md border border-line px-space-3 text-ui-small">
            {agent.id === runtime ? "Back to Tandem's own agent" : `Threads only on ${agent.name}`}
          </button>
        )}
        {!agent && shown && !models.length && (
          <p className="px-space-2 text-ui-meta text-ink-2">{shown.check?.message ?? (usable(shown) ? "Looking for models…" : "Add a key in Providers to use these models.")}</p>
        )}
        <button type="button" onClick={onRunsOn} className="mt-space-1 flex items-center gap-space-2 border-t border-line px-space-2 pt-space-2 text-left">
          <Laptop size={14} className="text-ink-2" aria-hidden="true" />
          Runs on
          <span className="ml-auto text-ui-meta text-ink-2">This Mac · {runsOn}</span>
        </button>
        <button type="button" onClick={onManage} className="flex items-center gap-space-2 px-space-2 pt-space-1 text-left">
          <Settings2 size={14} className="text-ink-2" aria-hidden="true" />
          Manage providers
        </button>
      </div>
    </div>
  );
}
