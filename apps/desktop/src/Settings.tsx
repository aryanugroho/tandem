import type { Project } from "@tandem/store";
import { ChevronLeft, Folder, Lock } from "@wonderblok/icons/react";
import { type ReactNode, useState } from "react";
import type { Client } from "./api.ts";
import { MemoryTab } from "./Memory.tsx";
import { ProjectTab } from "./ProjectTab.tsx";
import { Rules } from "./Rules.tsx";

/** Which settings page is open: the app's saved rules, or one project. */
export type SettingsPage = { projectId: string | null };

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
    <nav aria-label="Settings" className="flex w-[240px] shrink-0 flex-col gap-space-1 overflow-y-auto border-r border-line bg-bg px-space-2 pb-space-2">
      <div data-tauri-drag-region className="h-[48px] shrink-0" />
      <Item current={false} onClick={onBack}>
        <ChevronLeft size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        {backTo ? `Back to ${backTo}` : "Back"}
      </Item>
      <p className="mt-space-4 px-space-2 text-ui-label text-ink-2">App</p>
      <Item current={page.projectId === null} onClick={() => onPage({ projectId: null })}>
        <Lock size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Permissions and quota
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
  onChanged(): void;
  onError(cause: unknown): void;
};

const tabs = {
  general: ["General", "Settings for this project only. Anything not set here uses the app setting."],
  folders: ["Folders", "Threads in this project can work in these folders. Your storage folder is always one of them."],
  memory: ["Memory", "What Tandem remembers about this project. Threads read it before they start."],
} as const;
type Tab = keyof typeof tabs;

export function SettingsScreen({ client, projects, page, pickFolder, onChanged, onError }: Props) {
  const [tab, setTab] = useState<Tab>("general");
  const project = projects.find((candidate) => candidate.id === page.projectId);
  if (!project) return <Rules client={client} projects={projects} onError={onError} />;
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
        {tab === "memory" ? (
          <MemoryTab key={project.id} client={client} project={project} onError={onError} />
        ) : (
          <ProjectTab key={project.id} tab={tab} client={client} projectId={project.id} pickFolder={pickFolder} onChanged={onChanged} onError={onError} />
        )}
      </div>
    </div>
  );
}
