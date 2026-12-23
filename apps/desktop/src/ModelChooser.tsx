import type { Quota, Spend } from "@tandem/core";
import { Bot, Check, ChevronDown, ChevronRight, Laptop, Search, Server, Split } from "@wonderblok/icons/react";
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { makers } from "./Agents.tsx";
import type { Client, RuntimeChoice } from "./api.ts";
import { BrandMark, Segmented } from "./parts.tsx";
import { QuotaBar } from "./QuotaBar.tsx";
import { type AgentModels, type ProviderRow, usable, useAgentModels, useProviders } from "./useProviders.ts";
import { filled, openWindows, resetText, windowName } from "./windows.ts";

type Props = {
  client: Client;
  /** The model the next message uses, as "provider:id" or "agent:<id>[:<model>]". */
  chosen: string;
  /** `chosen`, as people call it. */
  chosenName: string;
  /** What plans a message with nothing picked, written the same way. */
  coordinator: string;
  onChoose(model: string): void;
  /** The outside agents, and the one this message's threads run on ("" leaves it to the routing). */
  runtimes: RuntimeChoice[];
  runtime: string;
  onRuntime(id: string): void;
  onRunsOn(): void;
  onManage(): void;
  onError(cause: unknown): void;
};

/** An agent or a provider: who can do the work, and what it offers. */
type Source = {
  /** "agent:<id>" or the provider's id: the front of what choosing one of its models sends. */
  id: string;
  name: string;
  mark: ReactNode;
  about: string;
  /** How full its fullest plan window is, 0 to 1. */
  used?: number;
  models: { spec: string; name: string }[];
  /** Said in place of, or under, its models. */
  message?: string;
  /** What has to happen first, as the button that leads there. */
  setup?: string;
};

/** `inUse`: the models chosen now or by default. */
function agentSource(agent: RuntimeChoice, quota: Quota | undefined, found: AgentModels[string] | undefined, inUse: string[]): Source {
  const base = { id: `agent:${agent.id}`, name: agent.name, mark: makers[agent.id] ? <BrandMark model={`${makers[agent.id]}:`} size="size-[16px]" /> : <Bot size={16} className="shrink-0 text-ink-2" aria-hidden="true" />, models: [] };
  if (!agent.installed) return { ...base, about: "Not installed", setup: "Install" };
  if (agent.signedOut || found?.signedOut) return { ...base, about: "Not signed in", setup: "Sign in" };
  const window = quota && openWindows(quota.windows, agent.name)[0];
  const used = window && (`${window.blocked || window.used === null ? "" : `${Math.round(window.used * 100)}% of the `}${windowName(window)}${window.blocked ? " used up" : window.used === null ? "" : " used"}`);
  return {
    ...base,
    about: window ? [used, resetText(window.resetsAt)].filter(Boolean).join(" · ") : "Plan · no reading yet",
    ...(window ? { used: filled(window) } : {}),
    // The agent decides when no model is named: offered where that is in use, and where it cannot list any.
    models: [...(inUse.includes(base.id) || (found && !found.models.length) ? [{ spec: base.id, name: "Default model" }] : []), ...(found?.models ?? []).map((model) => ({ spec: `${base.id}:${model.id}`, name: model.name }))],
    ...(!found ? { message: "Looking for models…" } : found.models.length ? {} : { message: `It did not list its models: ${found.error ?? "it listed none"}` }),
  };
}

function providerSource(provider: ProviderRow, spend: Spend | undefined): Source {
  const { check } = provider;
  const base = { id: provider.id, name: provider.local ? provider.name : `${provider.name} API`, mark: provider.local ? <Server size={16} className="shrink-0 text-ink-2" aria-hidden="true" /> : <BrandMark model={`${provider.id}:`} size="size-[16px]" />, models: [] };
  if (!usable(provider)) return { ...base, about: "No key yet", setup: "Add key" };
  if (check?.status === "rejected") return { ...base, about: "Key rejected", setup: "Update key" };
  if (check && check.status !== "ok") return { ...base, about: check.status === "no-credit" ? "Out of credit" : "Not reachable", setup: "Check" };
  return {
    ...base,
    // Only what Claude costs is known.
    about: provider.local ? "On this Mac · no quota" : ["Pay per use", provider.id === "anthropic" && spend && `$${spend.spentUsd.toFixed(2)} today`].filter(Boolean).join(" · "),
    models: (check?.models ?? []).map((model) => ({ spec: `${provider.id}:${model.id}`, name: model.name })),
    ...(!check ? { message: "Looking for models…" } : check.models.length ? {} : { message: "It lists no models" }),
  };
}

// In pixels: what the window's title bar takes, and the space kept above and below the chooser.
const titleBar = 44;
const gap = 8;

const row = "flex w-full items-center rounded-radius-md text-left focus-visible:-outline-offset-2! focus-visible:bg-accent-bg";

/** One list to search: every agent and provider with what is left on it, and its models under it. */
export function ModelChooser({ client, chosen, chosenName, coordinator, onChoose, runtimes, runtime, onRuntime, onRunsOn, onManage, onError }: Props) {
  const [providers] = useProviders(client, onError);
  const [quota, setQuota] = useState<Quota>();
  const [spend, setSpend] = useState<Spend>();
  useEffect(() => {
    client.quota().then(setQuota, onError);
    client.spend().then(setSpend, onError);
  }, [client, onError]);
  const found = useAgentModels(client, runtimes.filter((each) => each.installed && !each.signedOut).map((each) => each.id).join(","), onError);
  const [side, setSide] = useState<"coordinator" | "threads">("coordinator");
  const [open, setOpen] = useState(chosen.split(":").slice(0, chosen.startsWith("agent:") ? 2 : 1).join(":"));
  const [typed, setTyped] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // It opens upwards, from the middle of the window in a new chat: only as tall as the room there.
  // In a narrow chat it is wider than what is left of its button, and goes over what is on the right instead.
  const [room, setRoom] = useState({ maxHeight: 0, right: 0 });
  useLayoutEffect(() => {
    const measure = () => {
      // The row it is placed in.
      const anchor = panel.current!.parentElement!.closest(".relative")!.getBoundingClientRect();
      setRoom({ maxHeight: anchor.top - titleBar - 2 * gap, right: Math.min(0, anchor.right - panel.current!.offsetWidth - gap) });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const query = typed.trim().toLowerCase();
  const has = (text: string) => text.toLowerCase().includes(query);

  const agents = runtimes.map((each) => agentSource(each, quota, found[each.id], [chosen, coordinator]));
  const threads = side === "threads";
  // A match on the name keeps all its models; otherwise only the models that match.
  const sources = (threads ? agents : [...agents, ...providers.map((each) => providerSource(each, spend))]).flatMap((source) => {
    if (has(source.name)) return [source];
    const models = threads ? [] : source.models.filter((model) => has(model.name));
    return models.length ? [{ ...source, models }] : [];
  });
  const ready = sources.filter((source) => !source.setup);
  const missing = sources.filter((source) => source.setup);
  // A model picked for the message runs its threads too, whatever the routing says.
  const usual = chosen === coordinator ? { name: "By task", about: "Follows the routing in Settings" } : { name: "Same as coordinator", about: "What is picked for this message runs its threads" };
  const usualShown = threads && has(usual.name);

  // The arrow keys walk the rows themselves, so Return presses the one that has the focus.
  const keys = (event: KeyboardEvent) => {
    const rows = [...list.current!.querySelectorAll("button")];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      // In the tabs above, the arrows choose between the two.
      if (at < 0 && event.target !== input.current) return;
      event.preventDefault();
      const next = at + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0) input.current!.focus();
      else rows[next]?.focus();
    } else if (event.key === "Enter" && event.target === input.current) {
      event.preventDefault();
      if (query) list.current!.querySelector<HTMLButtonElement>("button[data-pick]")?.click();
    } else if (at >= 0 && event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey) input.current!.focus();
  };

  // Muted text is too faint on the picked row.
  const names = (source: Pick<Source, "name" | "about">, picked = false) => (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-ui-strong">{source.name}</span>
      <span className={`truncate text-ui-meta ${picked ? "" : "text-ink-2"}`}>{source.about}</span>
    </span>
  );
  const bar = (source: Source) =>
    source.used !== undefined && (
      <span className="w-[96px] shrink-0">
        <QuotaBar used={source.used} warn={source.used * 100 >= quota!.warnAt} />
      </span>
    );
  const tick = <Check size={16} className="shrink-0 text-accent" aria-hidden="true" />;
  const head = `${row} min-h-[44px] gap-space-3 px-space-3 py-space-1`;

  const readyRow = (source: Source) => {
    if (threads) {
      const id = source.id.slice("agent:".length);
      return (
        <button key={source.id} type="button" data-pick aria-pressed={id === runtime} onClick={() => onRuntime(id)} className={`${head} ${id === runtime ? "bg-accent-bg" : "hover:bg-bg"}`}>
          {source.mark}
          {names(source, id === runtime)}
          {bar(source)}
          {id === runtime && tick}
        </button>
      );
    }
    const shown = query !== "" || source.id === open;
    // The agent's own default is not one more model.
    const count = source.models.filter((model) => model.spec !== source.id).length;
    return (
      <div key={source.id} role="group" aria-label={source.name}>
        <button type="button" aria-expanded={shown} onClick={() => setOpen(source.id === open ? "" : source.id)} className={`${head} hover:bg-bg`}>
          {source.mark}
          {names(source)}
          {bar(source)}
          {!shown && count > 0 && <span className="shrink-0 text-ui-meta text-ink-2">{count === 1 ? "1 model" : `${count} models`}</span>}
          {shown ? <ChevronDown size={14} className="shrink-0" aria-hidden="true" /> : <ChevronRight size={14} className="shrink-0" aria-hidden="true" />}
        </button>
        {shown &&
          source.models.map((model) => (
            <button
              key={model.spec}
              type="button"
              data-pick
              aria-pressed={model.spec === chosen}
              onClick={() => onChoose(model.spec)}
              className={`${row} h-[32px] gap-space-2 pr-space-3 pl-[40px] ${model.spec === chosen ? "bg-accent-bg font-semibold" : "hover:bg-bg"}`}
            >
              <span className="truncate">{model.name}</span>
              {model.spec === coordinator && <span className="shrink-0 text-ui-meta font-normal">Your default</span>}
              {model.spec === chosen && <span className="ml-auto">{tick}</span>}
            </button>
          ))}
        {shown && source.message && <p className="selectable py-space-1 pr-space-3 pl-[40px] text-ui-meta text-ink-2">{source.message}</p>}
      </div>
    );
  };

  return (
    <div ref={panel} style={room} role="dialog" aria-label="Model" onKeyDown={keys} className="absolute bottom-full z-10 mb-space-2 flex w-[560px] max-w-[calc(100vw-48px)] flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-3 shadow-lg">
      {runtimes.length > 0 && (
        <Segmented<"coordinator" | "threads">
          label="Choose for"
          each="flex-1"
          value={side}
          options={[
            { value: "coordinator", label: "Coordinator", note: chosenName },
            { value: "threads", label: "Threads", note: runtimes.find((each) => each.id === runtime)?.name ?? usual.name },
          ]}
          onChange={setSide}
        />
      )}
      <label className="flex h-[32px] shrink-0 items-center gap-space-2 rounded-radius-md border border-line bg-field px-space-3">
        <Search size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        <input
          ref={input}
          autoFocus
          aria-label="Search agents and models"
          placeholder={threads ? "Search agents" : "Search agents and models"}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          className="min-w-0 flex-1 bg-transparent outline-none! placeholder:text-ink-2"
        />
        <span className="shrink-0 text-ui-meta text-ink-2" aria-hidden="true">
          ↑↓ then ↩
        </span>
      </label>
      <div ref={list} className="flex max-h-[min(460px,50vh)] min-h-0 flex-col gap-space-2 overflow-y-auto">
        {(usualShown || ready.length > 0) && (
          <section aria-label="Ready" className="flex flex-col">
            <h3 className="px-space-3 py-space-1 text-ui-label text-ink-2">Ready</h3>
            {usualShown && (
              <button type="button" data-pick aria-pressed={runtime === ""} onClick={() => onRuntime("")} className={`${head} ${runtime === "" ? "bg-accent-bg" : "hover:bg-bg"}`}>
                <Split size={16} className="shrink-0 text-ink-2" aria-hidden="true" />
                {names(usual, runtime === "")}
                {runtime === "" && tick}
              </button>
            )}
            {ready.map(readyRow)}
          </section>
        )}
        {missing.length > 0 && (
          <section aria-label="Needs setup" className="flex flex-col">
            <h3 className="px-space-3 py-space-1 text-ui-label text-ink-2">Needs setup</h3>
            {missing.map((source) => (
              <div key={source.id} className="flex min-h-[44px] items-center gap-space-3 px-space-3 py-space-1">
                {source.mark}
                {names(source)}
                <button type="button" aria-label={`${source.setup} for ${source.name}`} onClick={onManage} className="h-[28px] shrink-0 rounded-radius-md border border-line bg-ground px-space-3 text-ui-small">
                  {source.setup}
                </button>
              </div>
            ))}
          </section>
        )}
        {query && !usualShown && !sources.length && <p className="px-space-3 py-space-2 text-ink-2">Nothing matches</p>}
      </div>
      <div className="flex items-center border-t border-line pt-space-2 text-ui-small">
        <button type="button" onClick={onRunsOn} className="flex h-[28px] items-center gap-space-2 rounded-radius-md px-space-3 hover:bg-bg">
          <Laptop size={14} className="text-ink-2" aria-hidden="true" />
          Threads run on this Mac
        </button>
        <button type="button" onClick={onManage} className="ml-auto h-[28px] rounded-radius-md px-space-3 hover:bg-bg">
          Manage providers
        </button>
      </div>
    </div>
  );
}
