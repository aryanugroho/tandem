import type { Project } from "@tandem/store";
import { CircleCheck, Plug, Plus, RefreshCw, Settings, Trash, X } from "@wonderblok/icons/react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import type { Client, McpItem, McpList, McpTest } from "./api.ts";
import { BrandMark, Toggle } from "./parts.tsx";

const select = "h-[26px] rounded-radius-md border border-line bg-surface px-space-2";
const plain = "flex h-[26px] items-center gap-space-1 rounded-radius-md px-space-2";
const card = "divide-y divide-line rounded-radius-ml border border-line";
const field = "h-[30px] w-full rounded-radius-md border border-line bg-surface px-space-2";

const brands: Record<string, string> = { "Claude Code": "anthropic:", Codex: "openai:", Antigravity: "google:" };

const statuses = {
  connected: ["Connected", "bg-ok-bg text-ok"],
  failed: ["Failed", "bg-danger-bg text-danger"],
  "sign-in": ["Needs sign-in", "bg-warn-bg text-warn"],
  off: ["Off", "border border-line text-ink-2"],
  unknown: ["Checking…", "text-ink-2"],
} as const;

function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-space-2">
      <div className="flex min-h-[26px] items-center justify-between">
        <h3 className="text-ui-label text-ink-2">{title}</h3>
        {action}
      </div>
      <div className={card}>{children}</div>
    </section>
  );
}

const Nothing = ({ children }: { children: ReactNode }) => <p className="p-space-3 text-ink-2">{children}</p>;

/** A global server on a project's page, where only the switch matters. */
const compact = (item: McpItem, projectId: string | null) => projectId !== null && item.scope === "global";

/** What a server's row says under its name. */
function note(item: McpItem, projectId: string | null): string {
  if (item.changed) return "Its definition changed since you turned it on, so it is off.";
  const parts = [];
  if (item.scope === "repo") parts.push(`From ${item.from.join(" and ")} in this repository. Turning it on runs this command.`);
  if (projectId !== null && item.offEverywhere) parts.push("Off everywhere. Turn it on in the global settings.");
  if (item.reads.length) parts.push(`Reads ${item.reads.join(", ")}.`);
  if (item.missing.length) parts.push(`Not set: ${item.missing.join(", ")}.`);
  if (item.error) parts.push(item.error);
  if (item.on && item.signIn === "out" && item.status === "sign-in" && URL.canParse(item.line)) {
    parts.push(`Signing in gives ${new URL(item.line).host} access to the account you sign in with.`);
  }
  if (compact(item, projectId)) {
    if (!item.on && !item.offEverywhere) parts.unshift("Off here.");
    if (item.from.includes("Tandem")) parts.unshift("Added in Tandem.");
  }
  return parts.join(" ");
}

type RowProps = { item: McpItem; projectId: string | null; children?: ReactNode; onToggle(on: boolean): void };

function ServerRow({ item, projectId, onToggle, children }: RowProps) {
  const [label, color] = statuses[item.status];
  const writing = item.tools.filter((tool) => tool.writes).length;
  const short = compact(item, projectId);
  return (
    <div className="flex items-center gap-space-3 p-space-3" role="group" aria-label={item.name}>
      <span className="flex size-[28px] shrink-0 items-center justify-center rounded-radius-md bg-accent-bg font-semibold text-accent" aria-hidden="true">
        {item.name.slice(0, 1).toUpperCase()}
      </span>
      <div className="selectable min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-space-2">
          <span className="text-ui-strong">{item.name}</span>
          {item.scope !== "repo" &&
            item.from.filter((from) => !short || from !== "Tandem").map((from) => (
              <span key={from} className="flex items-center gap-space-1 rounded-radius-full border border-line px-space-2 text-ui-meta text-ink-2">
                <BrandMark model={brands[from] ?? ""} />
                {from === "Tandem" ? "Added in Tandem" : `from ${from}`}
              </span>
            ))}
        </p>
        {!short && (
          <p className="truncate font-mono text-ui-code text-ink-2" title={item.line}>
            {item.line}
          </p>
        )}
        <p className="text-ui-meta break-words text-ink-2">{note(item, projectId)}</p>
      </div>
      {(!short || item.status === "failed" || item.status === "sign-in") && (
        <span
          className={`shrink-0 rounded-radius-full px-space-2 text-ui-meta ${color}`}
          title={item.tools.length ? `${item.tools.length} tools, ${writing} of them ask first` : undefined}
        >
          {label}
        </span>
      )}
      {children}
      <Toggle
        label={`Use ${item.name}`}
        on={item.on}
        disabled={projectId !== null && item.offEverywhere}
        onChange={onToggle}
      />
    </div>
  );
}

/** Which projects a global server is on in. */
function Scope({ item, projects, onChange }: { item: McpItem; projects: Project[]; onChange(projectId: string, on: boolean): void }) {
  const on = projects.filter((project) => !item.offIn.includes(project.id)).length;
  return (
    <details className="relative shrink-0">
      <summary className={`${select} flex cursor-pointer items-center whitespace-nowrap`}>
        {on === projects.length ? "All projects" : `${on} of ${projects.length} projects`}
      </summary>
      <div className="absolute right-0 z-10 flex min-w-[180px] flex-col gap-space-1 rounded-radius-md border border-line bg-surface p-space-2 shadow-lg">
        {projects.length === 0 && <p className="text-ui-meta text-ink-2">No projects yet</p>}
        {projects.map((project) => (
          <label key={project.id} className="flex items-center gap-space-2">
            <input type="checkbox" checked={!item.offIn.includes(project.id)} onChange={(event) => onChange(project.id, event.target.checked)} />
            {project.name}
          </label>
        ))}
      </div>
    </details>
  );
}

type FormProps = { client: Client; projectId: string | null; onClose(): void; onAdded(list: McpList): void; onError(cause: unknown): void };

function AddServer({ client, projectId, onClose, onAdded, onError }: FormProps) {
  const [name, setName] = useState("");
  const [http, setHttp] = useState(false);
  const [command, setCommand] = useState("");
  const [url, setUrl] = useState("");
  const [variable, setVariable] = useState("");
  const [tested, setTested] = useState<McpTest | "testing" | null>(null);
  const server = () => ({
    projectId,
    name,
    ...(http ? { url, token: variable.trim() } : { command, env: variable.split(/[\s,]+/).filter(Boolean) }),
  });
  const add = (event: FormEvent) => {
    event.preventDefault();
    client.changeMcp("add", server()).then((list) => {
      onAdded(list);
      onClose();
    }, onError);
  };
  const test = () => {
    setTested("testing");
    client.testMcp(server()).then(setTested, (cause) => (setTested(null), onError(cause)));
  };
  const writes = tested && tested !== "testing" ? tested.tools.filter((tool) => tool.writes).map((tool) => tool.name) : [];
  const named = variable.trim().split(/[\s,]+/).filter(Boolean);
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-shadow">
      <form role="dialog" aria-modal="true" aria-label="Add an MCP server" onSubmit={add} className="flex max-h-[90vh] w-[480px] flex-col gap-space-3 overflow-y-auto rounded-radius-ml bg-surface p-space-5 shadow-xl">
        <div className="flex items-start gap-space-3">
          <span className="flex size-[28px] shrink-0 items-center justify-center rounded-radius-md bg-accent-bg text-accent">
            <Plug size={14} aria-hidden="true" />
          </span>
          <div className="flex-1">
            <h2 className="text-ui-strong">Add an MCP server</h2>
            <p className="text-ui-meta text-ink-2">Saved in Tandem's own config. Configs of other tools are never edited.</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="flex size-[24px] items-center justify-center">
            <X size={14} />
          </button>
        </div>
        <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
          Name
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} className={`${field} text-ink`} />
        </label>
        <div role="group" aria-label="Transport" className="flex items-center gap-space-1">
          <span className="mr-space-2 text-ui-label text-ink-2">Transport</span>
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              aria-pressed={http === value}
              onClick={() => setHttp(value)}
              className={`h-[26px] rounded-radius-md px-space-3 ${http === value ? "bg-bg font-semibold" : "text-ink-2"}`}
            >
              {value ? "HTTP" : "stdio"}
            </button>
          ))}
        </div>
        <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
          {http ? "Address" : "Command"}
          <input
            value={http ? url : command}
            placeholder={http ? "https://mcp.example.com/mcp" : "npx -y @acme/docs-mcp"}
            onChange={(event) => (http ? setUrl : setCommand)(event.target.value)}
            className={`${field} font-mono text-ink`}
          />
        </label>
        <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
          {http ? "Token variable" : "Environment variables"}
          <input value={variable} placeholder="ACME_TOKEN" onChange={(event) => setVariable(event.target.value)} className={`${field} font-mono text-ink`} />
        </label>
        {named.length > 0 && (
          <p className="text-ui-meta text-ink-2">
            The config keeps {named.map((key) => `\${${key}}`).join(", ")}. The value is read from the Keychain at launch. Add it in Terminal with:{" "}
            <code className="selectable font-mono">security add-generic-password -s dev.tandem.app -a mcp:{named[0]} -w</code>
          </p>
        )}
        {tested === "testing" && <p role="status" className="text-ink-2">Connecting…</p>}
        {tested && tested !== "testing" && (
          <div role="status" className={`flex gap-space-2 rounded-radius-md p-space-3 ${tested.status === "connected" ? "bg-ok-bg" : "bg-danger-bg"}`}>
            {tested.status === "connected" && <CircleCheck size={14} className="shrink-0 text-ok" aria-hidden="true" />}
            <div>
              <p className="text-ui-strong">{tested.status === "connected" ? `Connected · ${tested.tools.length} tools` : statuses[tested.status][0]}</p>
              <p className="text-ui-meta break-words">
                {tested.status !== "connected"
                  ? tested.error
                  : writes.length
                    ? `${writes.length} of them can change things (${writes.join(", ")}), so Tandem asks before using them.`
                    : "All of them say they only read."}
              </p>
            </div>
          </div>
        )}
        <div className="flex items-center justify-end gap-space-2">
          <button type="button" onClick={onClose} className="h-[30px] px-space-3">
            Cancel
          </button>
          <button type="button" onClick={test} className="flex h-[30px] items-center gap-space-1 rounded-radius-md border border-line px-space-3">
            <RefreshCw size={14} aria-hidden="true" />
            Test
          </button>
          <button type="submit" className="h-[30px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
            Add server
          </button>
        </div>
      </form>
    </div>
  );
}

type Props = {
  client: Client;
  projects: Project[];
  /** The project whose servers these are, or null for the app's page. */
  projectId: string | null;
  onGlobal(): void;
  onError(cause: unknown): void;
};

export function McpServers({ client, projects, projectId, onGlobal, onError }: Props) {
  const [list, setList] = useState<McpList | null>(null);
  const [adding, setAdding] = useState(false);
  /** The server whose sign-in page is open in the browser. */
  const [signing, setSigning] = useState<string | null>(null);
  // Connecting takes a moment, so the list shows first and statuses follow.
  const scan = useCallback(
    () =>
      client.mcp(projectId).then((found) => {
        setList(found);
        return client.changeMcp("check", { projectId }).then(setList);
      }).catch(onError),
    [client, projectId, onError],
  );
  useEffect(() => void scan(), [scan]);
  if (!list) return <p className="text-ink-2">Looking for MCP servers…</p>;

  const signIn = (item: McpItem) => {
    setSigning(item.id);
    void client.changeMcp("sign-in", { projectId, id: item.id }).then(setList, onError).finally(() => setSigning(null));
  };
  const change = (action: "toggle" | "settings" | "remove" | "sign-out", body: Record<string, unknown>) =>
    client.changeMcp(action, { projectId, ...body }).then((next) => {
      // A server just turned on has not been connected to yet.
      setList(next);
      if ((action === "toggle" && body["on"]) || action === "sign-out") void client.changeMcp("check", { projectId }).then(setList, onError);
    }, onError);
  const row = (item: McpItem) => (
    <ServerRow key={item.id} item={item} projectId={projectId} onToggle={(on) => void change("toggle", { id: item.id, on })}>
      {item.on && item.signIn !== null && item.status === "sign-in" && (
        <button type="button" disabled={signing !== null} onClick={() => signIn(item)} className={`${select} shrink-0`}>
          {signing === item.id ? "Waiting for the browser…" : "Sign in"}
        </button>
      )}
      {item.signIn === "in" && (
        <button type="button" onClick={() => void change("sign-out", { id: item.id })} className={`${select} shrink-0`}>
          Sign out
        </button>
      )}
      {projectId === null && (
        <Scope item={item} projects={projects} onChange={(id, on) => void client.changeMcp("toggle", { id: item.id, on, projectId: id }).then(scan, onError)} />
      )}
      {item.removable && (projectId === null || item.scope === "project") && (
        <button type="button" aria-label={`Remove ${item.name}`} onClick={() => void change("remove", { id: item.id })} className="flex size-[26px] shrink-0 items-center justify-center text-ink-2">
          <Trash size={14} />
        </button>
      )}
    </ServerRow>
  );
  const addButton = (
    <button type="button" onClick={() => setAdding(true)} className={plain}>
      <Plus size={14} aria-hidden="true" />
      Add server
    </button>
  );
  const scanButton = (
    <button type="button" onClick={() => void scan()} className={plain}>
      <RefreshCw size={14} aria-hidden="true" />
      Scan again
    </button>
  );
  const problems = list.errors.map((error) => (
    <p key={error.file} role="alert" className="text-ui-meta text-danger">
      {error.file}: {error.message}
    </p>
  ));
  const global = list.servers.filter((item) => item.scope === "global");

  return (
    <>
      {problems}
      {projectId === null ? (
        <>
          <Group title="Found in your other tools" action={scanButton}>
            {global.filter((item) => !item.removable).map(row)}
            {!global.some((item) => !item.removable) && <Nothing>Nothing set up in Claude Code, Cursor, Codex or Antigravity.</Nothing>}
          </Group>
          <p className="text-ui-meta text-ink-2">
            On in every project by default. Turn one off for a single project in its settings. Tandem reads these configs and never edits them.
          </p>
          <Group title="Added in Tandem" action={addButton}>
            {global.filter((item) => item.removable).map(row)}
            {!global.some((item) => item.removable) && <Nothing>No servers added yet.</Nothing>}
          </Group>
          <Group title="Who can use them">
            <label className="flex items-center justify-between p-space-3">
              Coordinator
              <select value={String(list.coordinator)} onChange={(event) => void change("settings", { coordinator: event.target.value === "true" })} className={select}>
                <option value="true">All enabled servers</option>
                <option value="false">No servers</option>
              </select>
            </label>
            <label className="flex items-center justify-between p-space-3">
              <span>
                Threads
                <span className="block text-ui-meta text-ink-2">Only servers their task needs</span>
              </span>
              <select value={String(list.askAll)} onChange={(event) => void change("settings", { askAll: event.target.value === "true" })} className={select}>
                <option value="false">Ask for tools that write</option>
                <option value="true">Ask for every tool</option>
              </select>
            </label>
          </Group>
        </>
      ) : (
        <>
          <Group
            title="From your global servers"
            action={
              <button type="button" onClick={onGlobal} className={plain}>
                <Settings size={14} aria-hidden="true" />
                Global settings
              </button>
            }
          >
            {global.map(row)}
            {global.length === 0 && <Nothing>No global servers.</Nothing>}
          </Group>
          <p className="text-ui-meta text-ink-2">New global servers are on here unless you turn them off.</p>
          <Group title="Only in this project" action={addButton}>
            {list.servers.filter((item) => item.scope !== "global").map(row)}
            {global.length === list.servers.length && <Nothing>None. A .mcp.json in the project folder shows up here.</Nothing>}
          </Group>
          <Group title="Approvals here">
            <div className="flex items-center justify-between p-space-3">
              Tools that write
              <span className="text-ink-2">Ask each time</span>
            </div>
            <label className="flex items-center justify-between p-space-3">
              Tools that only read
              <select value={String(list.askReads)} onChange={(event) => void change("settings", { askReads: event.target.value === "true" })} className={select}>
                <option value="false">Allow</option>
                <option value="true">Ask each time</option>
              </select>
            </label>
          </Group>
        </>
      )}
      {adding && <AddServer client={client} projectId={projectId} onClose={() => setAdding(false)} onAdded={() => void scan()} onError={onError} />}
    </>
  );
}
