import type { Project } from "@tandem/store";
import { Bot, BotMessageSquare, ChevronLeft, Folder, HardDrive, KeyRound, LayoutGrid, Lock, Plug, Settings, Smile } from "@wonderblok/icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { Agents } from "./Agents.tsx";
import { BotSettings } from "./BotSettings.tsx";
import { CompanionSettings } from "./Companion.tsx";
import { General } from "./General.tsx";
import { Import } from "./Import.tsx";
import type { Client } from "./api.ts";
import { Catalog } from "./Catalog.tsx";
import { McpServers } from "./Mcp.tsx";
import { MemoryTab } from "./Memory.tsx";
import { Permissions } from "./Permissions.tsx";
import { Providers } from "./Providers.tsx";
import { ProjectTab } from "./ProjectTab.tsx";
import { Rules } from "./Rules.tsx";
import { Storage } from "./Storage.tsx";

/** Which settings page is open: one of the app's (saved rules unless `app` says otherwise), or one project. */
export type SettingsPage = { projectId: string | null; app?: "bot" | "general" | "companion" | "storage" | "import" | "mcp" | "catalog" | "agents" | "providers" | "rules"; tab?: "memory" };

function Item({ current, onClick, children }: { current: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-current={current ? "page" : undefined}
      onClick={onClick}
      className={`flex h-[28px] w-full shrink-0 items-center gap-space-2 rounded-radius-md px-space-2 text-left ${current ? "bg-accent-bg font-semibold" : "hover:bg-surface"}`}
    >
      {children}
    </button>
  );
}

type NavProps = { projects: Project[]; page: SettingsPage; backTo: string | undefined; onPage(page: SettingsPage): void; onBack(): void };

export function SettingsNav({ projects, page, backTo, onPage, onBack }: NavProps) {
  return (
    <nav aria-label="Settings" className="flex w-[240px] shrink-0 flex-col gap-space-1 overflow-y-auto border-r border-line bg-ground px-space-2 pb-space-2">
      <div data-tauri-drag-region className="h-[48px] shrink-0" />
      <Item current={false} onClick={onBack}>
        <ChevronLeft size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        {backTo ? `Back to ${backTo}` : "Back"}
      </Item>
      <p className="mt-space-4 px-space-2 text-ui-label text-ink-2">App</p>
      <Item current={page.app === "general"} onClick={() => onPage({ projectId: null, app: "general" })}>
        <Settings size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        General
      </Item>
      <Item current={page.app === "companion"} onClick={() => onPage({ projectId: null, app: "companion" })}>
        <Smile size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Companion
      </Item>
      <Item current={page.app === "storage" || page.app === "import"} onClick={() => onPage({ projectId: null, app: "storage" })}>
        <HardDrive size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Storage
      </Item>
      <Item current={page.app === "agents"} onClick={() => onPage({ projectId: null, app: "agents" })}>
        <Bot size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Agents
      </Item>
      <Item current={page.app === "providers"} onClick={() => onPage({ projectId: null, app: "providers" })}>
        <KeyRound size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Providers
      </Item>
      <Item current={page.projectId === null && (!page.app || page.app === "rules")} onClick={() => onPage({ projectId: null })}>
        <Lock size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Permissions and quota
      </Item>
      <Item current={page.app === "bot"} onClick={() => onPage({ projectId: null, app: "bot" })}>
        <BotMessageSquare size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Tandem Bot
      </Item>
      <Item current={page.app === "mcp"} onClick={() => onPage({ projectId: null, app: "mcp" })}>
        <Plug size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        MCP servers
      </Item>
      <Item current={page.app === "catalog"} onClick={() => onPage({ projectId: null, app: "catalog" })}>
        <LayoutGrid size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Catalog
      </Item>
      <p className="mt-space-4 px-space-2 text-ui-label text-ink-2">Projects</p>
      {projects.map((project) => (
        <Item key={project.id} current={page.projectId === project.id} onClick={() => onPage({ projectId: project.id })}>
          <Folder size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
          <span className="truncate">{project.name}</span>
        </Item>
      ))}
    </nav>
  );
}

type Props = {
  client: Client;
  projects: Project[];
  page: SettingsPage;
  pickFolder(): Promise<string | null>;
  restart?: (() => Promise<void>) | undefined;
  onChanged(): void;
  onError(cause: unknown): void;
  onPage(page: SettingsPage): void;
};

const tabs = {
  general: ["General", "Settings for this project only. Anything not set here uses the app setting."],
  folders: ["Folders", "Threads in this project can work in these folders. Tandem's own folder for this project's memory and files is always included."],
  mcp: ["MCP servers", "Which MCP servers threads in this project can use."],
  memory: ["Memory", "What Tandem remembers about this project. Threads read it before they start."],
} as const;
type Tab = keyof typeof tabs;

export function SettingsScreen({ client, projects, page, pickFolder, restart, onChanged, onError, onPage }: Props) {
  const [tab, setTab] = useState<Tab>(page.tab ?? "general");
  // Each time a page is asked for with a tab, show that tab.
  useEffect(() => void (page.tab && setTab(page.tab)), [page]);
  const project = projects.find((candidate) => candidate.id === page.projectId);
  const servers = (projectId: string | null) => (
    <McpServers
      key={projectId ?? "app"}
      client={client}
      projects={projects}
      projectId={projectId}
      onGlobal={() => onPage({ projectId: null, app: "mcp" })}
      onError={onError}
    />
  );
  const appPage = (title: string, about: string, body: ReactNode, width = "max-w-[680px]") => (
    <div className="flex-1 overflow-y-auto px-space-6 pb-space-7">
      <div className={`mx-auto flex ${width} flex-col gap-space-4`}>
        <div className="flex flex-col gap-space-1">
          <h2 className="text-ui-heading">{title}</h2>
          <p className="text-ink-2">{about}</p>
        </div>
        {body}
      </div>
    </div>
  );
  if (!project && page.app === "mcp") {
    return appPage("MCP servers", "Use the MCP servers you already set up in Claude Code, Cursor, Codex and Antigravity.", servers(null));
  }
  if (!project && page.app === "catalog") {
    const toServers = () => onPage({ projectId: null, app: "mcp" });
    return appPage("Catalog", "Servers you can add to Tandem.", <Catalog client={client} projects={projects} onServers={toServers} onError={onError} />, "max-w-[800px]");
  }
  if (!project && !page.app) {
    const rules = () => onPage({ projectId: null, app: "rules" });
    return appPage("Permissions and quota", "What agents can do without asking, and what happens when spend runs high.", <Permissions client={client} onRules={rules} onError={onError} />);
  }
  if (!project && page.app === "general") {
    return appPage("General", "How Tandem looks, starts and tells you things.", <General />);
  }
  if (!project && page.app === "companion") {
    return appPage("Companion", "Pick, rename or quiet the character that keeps you company.", <CompanionSettings />);
  }
  if (!project && page.app === "bot") {
    return appPage("Tandem Bot", "A teammate that watches your projects, tells you first, and does the safe parts on its own.", <BotSettings client={client} onError={onError} />);
  }
  if (!project && page.app === "storage") {
    const toImport = () => onPage({ projectId: null, app: "import" });
    return appPage("Storage", "The folder you already keep your work in. Tandem reads it, writes notes there when you approve, and keeps your settings in a hidden .tandem folder inside it.", <Storage client={client} pickFolder={pickFolder} restart={restart} onImport={toImport} onError={onError} />);
  }
  if (!project && page.app === "import") {
    return appPage("Import from other tools", "Bring work from other agents on this Mac into your storage folder, or just read it in place.", <Import client={client} onError={onError} />);
  }
  if (!project && page.app === "providers") {
    return appPage("Providers", "Who does the work and how they run.", <Providers client={client} onError={onError} />);
  }
  if (!project && page.app === "agents") {
    return appPage("Agents", "How the coordinator plans and hands work to threads.", <Agents client={client} onError={onError} />);
  }
  if (!project) return <Rules client={client} projects={projects} onError={onError} onBack={() => onPage({ projectId: null })} />;
  return (
    <div className="flex-1 overflow-y-auto px-space-6 pb-space-7">
      <div className="mx-auto flex max-w-[680px] flex-col gap-space-4">
        <div className="flex flex-col gap-space-1">
          <h2 className="text-ui-heading">{project.name}</h2>
          <p className="text-ink-2">{tabs[tab][1]}</p>
        </div>
        <div className="flex gap-space-1">
          {(Object.keys(tabs) as Tab[]).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={tab === value}
              onClick={() => setTab(value)}
              className={`h-[28px] rounded-radius-md px-space-3 ${tab === value ? "bg-bg font-semibold" : "text-ink-2"}`}
            >
              {tabs[value][0]}
            </button>
          ))}
        </div>
        {tab === "mcp" ? (
          servers(project.id)
        ) : tab === "memory" ? (
          <MemoryTab key={project.id} client={client} project={project} onError={onError} />
        ) : (
          <ProjectTab key={project.id} tab={tab} client={client} projectId={project.id} pickFolder={pickFolder} onChanged={onChanged} onError={onError} />
        )}
      </div>
    </div>
  );
}
