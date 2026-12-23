import type { PermissionSettings, Quota } from "@tandem/core";
import { ArrowDown, ArrowRight, ArrowUp, Check, ChevronRight, CirclePause, CornerDownRight, FolderCheck, FolderX, Gauge, GitBranch, Globe, Hand, Plug, Terminal } from "@wonderblok/icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { makers } from "./Agents.tsx";
import type { Client, RuntimeChoice } from "./api.ts";
import { modes } from "./Mode.tsx";
import { BrandMark, Segmented, Toggle } from "./parts.tsx";
import { planWindows } from "./QuotaMonitor.tsx";
import { usedText } from "./windows.ts";

const row = "flex min-h-[56px] flex-wrap items-center gap-space-3 px-space-4 py-space-3 [&+&]:border-t [&+&]:border-line";
const control = "ml-auto shrink-0 rounded-radius-md border border-line bg-surface px-space-2";

function Setting({ Icon, label, about, children }: { Icon: typeof Gauge; label: string; about: string; children: ReactNode }) {
  return (
    <div className={row}>
      <Icon size={16} className="shrink-0 text-ink-2" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{label}</span>
        <span className="text-ui-meta text-ink-2">{about}</span>
      </span>
      {children}
    </div>
  );
}

/** Who takes over when a plan runs out, as a line that opens to be changed. */
function SwitchOrder({ order, agents, onChange }: { order: string[] | undefined; agents: RuntimeChoice[]; onChange(order: string[]): void }) {
  const [editing, setEditing] = useState(false);
  // Those the user never placed come after the ones they did.
  const place = (id: string) => (order?.includes(id) ? order.indexOf(id) : agents.length);
  const line = [...agents].sort((a, b) => place(a.id) - place(b.id));
  const mark = (agent: RuntimeChoice) => <BrandMark model={`${makers[agent.id]}:`} size="size-[16px]" />;
  const swap = (at: number) => {
    const ids = line.map((agent) => agent.id);
    [ids[at], ids[at + 1]] = [ids[at + 1]!, ids[at]!];
    onChange(ids);
  };
  const arrow = "flex size-[28px] items-center justify-center rounded-radius-md hover:bg-bg disabled:opacity-40";
  return (
    <div className={row}>
      <CornerDownRight size={16} className="shrink-0 text-ink-2" aria-hidden="true" />
      {agents.length < 2 ? (
        <p className="text-ink-2">There is no other agent to switch to yet. Threads pause and tell you.</p>
      ) : editing ? (
        <ol aria-label="Order to switch in" className="flex min-w-0 flex-1 flex-col">
          {line.map((agent, at) => (
            <li key={agent.id} className="flex min-h-[36px] items-center gap-space-2">
              <span className="w-[2ch] text-ink-2">{at + 1}</span>
              {mark(agent)}
              <span className="mr-auto truncate">{agent.name}</span>
              <button type="button" aria-label={`Move ${agent.name} up`} disabled={at === 0} onClick={() => swap(at - 1)} className={arrow}>
                <ArrowUp size={14} aria-hidden="true" />
              </button>
              <button type="button" aria-label={`Move ${agent.name} down`} disabled={at === line.length - 1} onClick={() => swap(at)} className={arrow}>
                <ArrowDown size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p aria-label="Order to switch in" className="flex min-w-0 flex-1 flex-wrap items-center gap-space-2">
          {order ? (
            line.map((agent, at) => (
              <span key={agent.id} className="flex items-center gap-space-2">
                {at > 0 && <ArrowRight size={14} className="text-ink-2" aria-label="then" />}
                {mark(agent)}
                {agent.name}
              </span>
            ))
          ) : (
            <span>The agent with the most left</span>
          )}
          <ArrowRight size={14} className="text-ink-2" aria-label="then" />
          <span className="text-ink-2">pause and tell me</span>
        </p>
      )}
      {agents.length > 1 && (
        <span className="ml-auto flex shrink-0 items-center gap-space-2 self-start">
          {editing && order && (
            <button type="button" onClick={() => onChange([])} className="h-[28px] px-space-2 text-ui-small">
              Most left first
            </button>
          )}
          <button type="button" onClick={() => setEditing(!editing)} className="h-[28px] rounded-radius-md border border-line px-space-3 text-ui-small">
            {editing ? "Done" : "Change order"}
          </button>
        </span>
      )}
    </div>
  );
}

const does = [
  { Icon: FolderCheck, label: "Write in trusted folders", about: "Your storage folder and folders you trust", in: ["Asks", "Runs", "Runs"] },
  { Icon: FolderX, label: "Write anywhere else", about: "Any other folder on this Mac", in: ["Asks", "Asks", "Runs"], block: "outsideWrites" },
  { Icon: Terminal, label: "Run commands", about: "Tests, builds, git. In Auto, deleting and pushing still ask", in: ["Asks", "Runs", "Runs"], block: "commands" },
  { Icon: Globe, label: "Use the network", about: "A command that reaches another machine", in: ["Asks", "Asks", "Runs"], block: "network" },
  { Icon: Plug, label: "Change things with MCP tools", about: "Reading never asks", in: ["Asks", "Asks once", "Runs"] },
] as const;
const always = "In every mode, secret files stay closed and agents stay in their sandbox. Pictures, voice and PR autofix pushes still ask.";

function Heading({ rules, onRules }: { rules: number; onRules(): void }) {
  return (
    <div className="flex items-center">
      <h3 className="text-ui-label text-ink-2">Permission mode</h3>
      <button type="button" onClick={onRules} className="ml-auto flex items-center gap-space-1 text-ui-small">
        {rules} saved {rules === 1 ? "rule" : "rules"}
        <ChevronRight size={14} className="text-ink-2" aria-hidden="true" />
      </button>
    </div>
  );
}

type Choices = { settings: PermissionSettings; onSave(change: Partial<PermissionSettings>): void };

function Blocks({ settings, onSave }: Choices) {
  return (
    <section className="flex flex-col gap-space-2">
      <h3 className="text-ui-label text-ink-2">Block in every mode</h3>
      <div className="flex flex-col rounded-radius-ml border border-line bg-surface">
        {does.flatMap((each) =>
          "block" in each
            ? [
                <Setting key={each.block} Icon={each.Icon} label={each.label} about={settings[each.block] === "never" ? "Blocked, also in Bypass" : "Follows the mode"}>
                  <Toggle label={`Block: ${each.label}`} on={settings[each.block] === "never"} onChange={(on) => onSave({ [each.block]: on ? "never" : "ask" })} />
                </Setting>,
              ]
            : [],
        )}
      </div>
    </section>
  );
}

function ModeSettings({ settings, onSave, rules, onRules }: Choices & { rules: number; onRules(): void }) {
  const { mode } = settings;
  const chosen = modes.findIndex((each) => each.value === mode);
  const cell = "flex w-[88px] shrink-0 items-center justify-center gap-space-1 text-ui-small";
  return (
    <>
      <p className="-mt-space-3 text-ink-2">New chats start in the mode you pick here. Each chat and thread can switch in its chatbox.</p>
      <section className="flex flex-col gap-space-2">
        <Heading rules={rules} onRules={onRules} />
        <div className="relative flex flex-col rounded-radius-ml border border-line bg-surface">
          <div role="radiogroup" aria-label="New chats start in" className="flex min-h-[56px] items-stretch px-space-4">
            <span className="mr-auto self-center">New chats start in</span>
            {modes.map((each) => (
              <label key={each.value} className={`mt-space-2 flex w-[88px] shrink-0 flex-col items-center justify-center rounded-t-radius-md ${each.value === mode ? "bg-pressed" : ""} has-focus-visible:outline-2 has-focus-visible:outline-accent`}>
                <input type="radio" name="usual" checked={each.value === mode} onChange={() => onSave({ mode: each.value })} className="sr-only" />
                <each.Icon size={16} className={each.value === "bypass" ? "text-warn" : each.value === mode ? "" : "text-ink-2"} aria-hidden="true" />
                <span className={`text-ui-small ${each.value === mode ? "font-semibold" : "text-ink-2"}`}>{"short" in each ? each.short : each.label}</span>
              </label>
            ))}
          </div>
          {does.map((each, index) => (
            <div key={each.label} className="flex min-h-[56px] items-stretch gap-space-3 border-t border-line px-space-4">
              <each.Icon size={16} className="shrink-0 self-center text-ink-2" aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col self-center py-space-2">
                <span>{each.label}</span>
                <span className="text-ui-meta text-ink-2">{each.about}</span>
              </span>
              <span className="flex">
                {each.in.map((says, at) => (
                  <span key={at} className={`${cell} ${at === chosen ? `bg-pressed ${index === does.length - 1 ? "mb-space-2 rounded-b-radius-md pt-space-2" : ""}` : "text-ink-2"}`}>
                    {says === "Runs" ? <Check size={14} className={at === chosen ? "text-ok" : ""} aria-hidden="true" /> : <Hand size={14} aria-hidden="true" />}
                    {says}
                  </span>
                ))}
              </span>
            </div>
          ))}
        </div>
        <p className="text-ui-meta text-ink-2">{always}</p>
      </section>
      <Blocks settings={settings} onSave={onSave} />
    </>
  );
}

type Props = { client: Client; onRules(): void; onError(cause: unknown): void };

export function Permissions({ client, onRules, onError }: Props) {
  const [settings, setSettings] = useState<PermissionSettings>();
  const [rules, setRules] = useState(0);
  const [limit, setLimit] = useState("");
  const [quota, setQuota] = useState<Quota>();
  const [runtimes, setRuntimes] = useState<RuntimeChoice[]>([]);
  const show = (next: PermissionSettings) => {
    setSettings(next);
    setLimit(next.dailyLimitUsd > 0 ? next.dailyLimitUsd.toFixed(2) : "");
  };
  useEffect(() => {
    client.permissions().then(show, onError);
    client.rules().then((found) => setRules(found.length), onError);
    client.quota().then(setQuota, onError);
    client.runtimes().then(setRuntimes, onError);
  }, [client, onError]);
  const save = (change: Partial<PermissionSettings>) => client.savePermissions(change).then(show, onError);
  const saveLimit = () => {
    const usd = Number(limit);
    if (limit.trim() === "" || usd === settings!.dailyLimitUsd) return show(settings!);
    void save({ dailyLimitUsd: usd });
  };
  if (!settings) return null;
  const readings = planWindows(quota, runtimes)
    .map(({ runtime, window }, index) => (window.used === null || window.blocked ? `${runtime.name}: ${usedText(window)}` : `${runtime.name} ${index ? "" : "is "}at ${Math.round(window.used * 100)}%`))
    .join(", ");
  return (
    <div className="flex flex-col gap-space-5">
      <ModeSettings settings={settings} onSave={(change) => void save(change)} rules={rules} onRules={onRules} />
      <section className="flex flex-col gap-space-2">
        <h3 className="text-ui-label text-ink-2">Quota guard</h3>
        <div className="flex flex-col rounded-radius-ml border border-line bg-surface">
          <Setting Icon={Gauge} label="Warn me at" about={readings || "Of a plan window, where the agent reports it"}>
            <Segmented label="Warn me at" each="min-w-[64px]" value={settings.warnAt} options={([70, 80, 90] as const).map((value) => ({ value, label: `${value}%` }))} onChange={(warnAt) => void save({ warnAt })} />
          </Setting>
          <Setting Icon={CirclePause} label="When a window is almost out" about="At 95%, a thread waits between two steps">
            <Segmented<PermissionSettings["atLimit"]>
              label="When a window is almost out"
              value={settings.atLimit}
              options={[
                { value: "pause", label: "Pause" },
                { value: "continue", label: "Keep going" },
                { value: "switch", label: "Switch agent" },
              ]}
              onChange={(atLimit) => void save({ atLimit })}
            />
          </Setting>
          <Setting Icon={GitBranch} label="Start more than 3 threads at once" about="Uses quota faster">
            <Segmented<string> label="Start more than 3 threads at once" value={settings.manyThreads} options={[{ value: "ask", label: "Ask" }, { value: "allow", label: "Allow" }]} onChange={(value) => void save({ manyThreads: value as "ask" })} />
          </Setting>
          {/* Never one the user added, which may be paid per use. */}
          {settings.atLimit === "switch" && <SwitchOrder order={settings.order} agents={runtimes.filter((each) => each.installed && !each.signedOut && !each.added)} onChange={(order) => void save({ order })} />}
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
