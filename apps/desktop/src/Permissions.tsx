import type { PermissionSettings, Quota } from "@tandem/core";
import { ArrowDown, ArrowRight, ArrowUp, ChevronRight, CirclePause, CornerDownRight, FolderCheck, FolderX, Gauge, GitBranch, Globe, Terminal } from "@wonderblok/icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { makers } from "./Agents.tsx";
import type { Client, RuntimeChoice } from "./api.ts";
import { BrandMark, Segmented, Toggle } from "./parts.tsx";
import { planWindows } from "./QuotaMonitor.tsx";
import { usedText } from "./windows.ts";

const row = "flex min-h-[56px] flex-wrap items-center gap-space-3 px-space-4 py-space-3 [&+&]:border-t [&+&]:border-line";
const control = "ml-auto shrink-0 rounded-radius-md border border-line bg-surface px-space-2";

const ask = { value: "ask", label: "Ask" } as const;
const allow = { value: "allow", label: "Allow" } as const;
const never = { value: "never", label: "Never" } as const;
// The stricter choice is on the left.
const rows = [
  { name: "trustedWrites", Icon: FolderCheck, label: "Write in trusted folders", about: "Your storage folder and folders you trust", options: [ask, allow] },
  { name: "outsideWrites", Icon: FolderX, label: "Write anywhere else", about: "Any other folder on this Mac", options: [never, ask] },
  { name: "commands", Icon: Terminal, label: "Run commands", about: "Tests, installs, git", options: [never, ask] },
  { name: "network", Icon: Globe, label: "Use the network", about: "A command that reaches another machine", options: [never, ask] },
  { name: "manyThreads", Icon: GitBranch, label: "Start more than 3 threads at once", about: "Uses quota faster", options: [ask, allow] },
] as const;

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
      {/* Right under the page's title. */}
      <p className="-mt-space-3 text-ink-2">
        Agents ask you first for {rows.filter((each) => settings[each.name] === "ask").length} of these {rows.length} actions.
      </p>
      <section className="flex flex-col gap-space-2">
        <div className="flex items-center">
          <h3 className="text-ui-label text-ink-2">What agents may do</h3>
          <button type="button" onClick={onRules} className="ml-auto flex items-center gap-space-1 text-ui-small">
            {rules} saved {rules === 1 ? "rule" : "rules"}
            <ChevronRight size={14} className="text-ink-2" aria-hidden="true" />
          </button>
        </div>
        <div className="flex flex-col rounded-radius-ml border border-line bg-surface">
          {rows.map((each) => (
            <Setting key={each.name} Icon={each.Icon} label={each.label} about={each.about}>
              <Segmented<string> label={each.label} value={settings[each.name]} options={each.options} onChange={(value) => void save({ [each.name]: value })} />
            </Setting>
          ))}
        </div>
        <p className="text-ui-meta text-ink-2">These cover Tandem's own tools. Outside agents bring their own, held by their sandbox.</p>
      </section>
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
