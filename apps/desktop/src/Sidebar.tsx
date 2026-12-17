import type { Project, SessionSummary } from "@tandem/store";
import { Folder, MessageCircle, Plus, Search, Settings, SquarePen } from "@wonderblok/icons/react";
import type { ReactNode } from "react";
import { TandemMark } from "./parts.tsx";

type Props = {
  projects: Project[];
  sessions: SessionSummary[];
  projectId: string | null;
  sessionId: string | null;
  onAddProject(): void;
  atHome: boolean;
  /** How many things wait for the user. */
  needs: number;
  onHome(): void;
  onSearch(): void;
  onNewChat(projectId: string | null): void;
  onOpen(session: SessionSummary): void;
  onSettings(): void;
  /** The quota gauge, beside Settings. */
  monitor: ReactNode;
};

const shortcut = "ml-auto font-sans text-ui-meta font-normal text-ink-2";

function Row({ current, label, onClick, children }: { current: boolean; label?: string; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={current ? "page" : undefined}
      onClick={onClick}
      className={`flex h-[28px] w-full shrink-0 items-center gap-space-2 rounded-radius-md px-space-2 text-left ${current ? "bg-accent-bg font-semibold" : "hover:bg-surface"}`}
    >
      {children}
    </button>
  );
}

export function Sidebar({ projects, sessions, projectId, sessionId, onAddProject, atHome, needs, onHome, onSearch, onNewChat, onOpen, onSettings, monitor }: Props) {
  const chats = (id: string | null) => sessions.filter((session) => session.projectId === id);
  const chatRow = (session: SessionSummary) => (
    <Row key={session.id} current={session.id === sessionId} onClick={() => onOpen(session)}>
      <MessageCircle size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
      <span className="truncate">{session.title}</span>
    </Row>
  );
  return (
    <nav aria-label="Conversations" className="flex w-[240px] shrink-0 flex-col gap-space-1 overflow-y-auto border-r border-line bg-bg px-space-2 pb-space-2">
      {/* Room for the window buttons of the desktop shell. */}
      <div data-tauri-drag-region className="h-[48px] shrink-0" />
      <Row current={atHome} label={needs ? `Home, ${needs} waiting` : "Home"} onClick={onHome}>
        <TandemMark />
        Home
        {needs > 0 && <span className="ml-auto rounded-radius-full bg-warn-bg px-space-2 text-ui-meta text-warn" aria-hidden="true">{needs}</span>}
      </Row>
      <Row current={false} label="Search" onClick={onSearch}>
        <Search size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Search
        <kbd className={shortcut} aria-hidden="true">⌘K</kbd>
      </Row>
      <Row current={false} label="New chat" onClick={() => onNewChat(null)}>
        <SquarePen size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        New chat
        <kbd className={shortcut} aria-hidden="true">⌘N</kbd>
      </Row>
      <div className="mt-space-4 flex items-center justify-between px-space-2">
        <p className="text-ui-label text-ink-2">Projects</p>
        <button type="button" aria-label="Add project folder" onClick={onAddProject} className="flex size-[20px] items-center justify-center text-ink-2">
          <Plus size={14} />
        </button>
      </div>
      {projects.length === 0 && <p className="px-space-2 text-ui-meta text-ink-2">No projects yet</p>}
      {projects.map((project) => (
        <div key={project.id}>
          <Row current={!atHome && sessionId === null && project.id === projectId} onClick={() => onNewChat(project.id)}>
            <Folder size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
            <span className="truncate">{project.name}</span>
          </Row>
          <div className="pl-space-4">{chats(project.id).map(chatRow)}</div>
        </div>
      ))}
      <p className="mt-space-4 px-space-2 text-ui-label text-ink-2">Chats</p>
      {chats(null).map(chatRow)}
      <div className="mt-auto flex items-center gap-space-1 pt-space-4">
        <div className="min-w-0 flex-1">
          <Row current={false} label="Settings" onClick={onSettings}>
            <Settings size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
            Settings
            <kbd className={shortcut} aria-hidden="true">⌘,</kbd>
          </Row>
        </div>
        {monitor}
      </div>
    </nav>
  );
}
