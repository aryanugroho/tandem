import type { Project, SessionSummary } from "@tandem/store";
import { BotMessageSquare, Folder, MessageCircle, PanelLeft, Plus, Search, Settings, SquarePen } from "@wonderblok/icons/react";
import { type ReactNode, useRef, useState } from "react";
import { TandemMark } from "./parts.tsx";

type Props = {
  projects: Project[];
  sessions: SessionSummary[];
  projectId: string | null;
  sessionId: string | null;
  onAddProject(): void;
  atHome: boolean;
  /** The project of each thing that waits for the user. */
  waiting: (string | null)[];
  /** Only icons, to leave the room to the conversation. */
  mini: boolean;
  onMini(mini: boolean): void;
  /** What a chat last said, for the card that shows when its icon is pointed at. */
  onPreview(sessionId: string): Promise<Preview>;
  onHome(): void;
  atBot: boolean;
  onBot(): void;
  onSearch(): void;
  onNewChat(projectId: string | null): void;
  onOpen(session: SessionSummary): void;
  onSettings(): void;
  /** The quota gauge, beside Settings. */
  monitor: ReactNode;
};

export type Preview = { text: string; count: number };

const badge = (count: number, place: string) =>
  count > 0 && (
    <span className={`rounded-radius-full bg-warn-bg px-space-2 text-ui-meta text-warn ${place}`} aria-hidden="true">
      {count}
    </span>
  );

const tile = "relative flex size-[32px] shrink-0 items-center justify-center rounded-radius-md";

/** A chat as an icon: pointing at it, or tabbing to it, says what it is about. */
function ChatIcon({ session, current, onOpen, onPreview }: { session: SessionSummary; current: boolean; onOpen(): void; onPreview: Props["onPreview"] }) {
  const [card, setCard] = useState<{ top: number; preview?: Preview } | null>(null);
  const shown = useRef(false);
  const show = (element: Element) => {
    const { top } = element.getBoundingClientRect();
    shown.current = true;
    setCard({ top: Math.min(top, window.innerHeight - 160) });
    // A card that cannot be filled still names the chat.
    void onPreview(session.id).then(
      (preview) => shown.current && setCard((known) => known && { ...known, preview }),
      () => {},
    );
  };
  const hide = () => {
    shown.current = false;
    setCard(null);
  };
  return (
    <>
      <button
        type="button"
        aria-label={session.title}
        aria-current={current ? "page" : undefined}
        onClick={() => {
          hide();
          onOpen();
        }}
        onMouseEnter={(event) => show(event.currentTarget)}
        onMouseLeave={hide}
        onFocus={(event) => show(event.currentTarget)}
        onBlur={hide}
        onKeyDown={(event) => event.key === "Escape" && hide()}
        className={`${tile} ${current ? "bg-surface" : "text-ink-2 hover:bg-surface"}`}
      >
        <MessageCircle size={16} aria-hidden="true" />
      </button>
      {card && (
        <div role="tooltip" style={{ top: card.top }} className="fixed left-[76px] z-20 flex w-[280px] flex-col gap-space-1 rounded-radius-ml border border-line bg-surface p-space-3 text-left shadow-lg">
          <p className="text-ui-strong break-words">{session.title}</p>
          {card.preview?.text && <p className="line-clamp-3 text-ui-meta text-ink-2">{card.preview.text}</p>}
          {card.preview && <p className="text-ui-meta text-ink-2">{card.preview.count === 1 ? "1 message" : `${card.preview.count} messages`}</p>}
        </div>
      )}
    </>
  );
}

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

export function Sidebar({ projects, sessions, projectId, sessionId, onAddProject, atHome, waiting, mini, onMini, onPreview, onHome, atBot, onBot, onSearch, onNewChat, onOpen, onSettings, monitor }: Props) {
  const needs = waiting.length;
  const waitingIn = (id: string) => waiting.filter((each) => each === id).length;
  const named = (name: string, count: number) => (count ? `${name}, ${count} waiting` : name);
  const homeName = named("Home", needs);
  const here = (id: string) => !atHome && sessionId === null && id === projectId;
  const chats = (id: string | null) => sessions.filter((session) => session.projectId === id);
  const chatRow = (session: SessionSummary) => (
    <Row key={session.id} current={session.id === sessionId} onClick={() => onOpen(session)}>
      <MessageCircle size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
      <span className="truncate">{session.title}</span>
    </Row>
  );
  if (mini) {
    const icon = `${tile} text-ink-2 hover:bg-surface`;
    const line = <span aria-hidden="true" className="my-space-1 h-px w-[32px] shrink-0 bg-line" />;
    return (
      <nav aria-label="Conversations" className="flex w-[72px] shrink-0 flex-col items-center gap-space-2 overflow-y-auto border-r border-line bg-ground pb-space-2">
        <div data-tauri-drag-region className="h-[48px] w-full shrink-0" />
        <button type="button" aria-label={homeName} aria-current={atHome ? "page" : undefined} onClick={onHome} className={`${tile} ${atHome ? "bg-accent-bg" : "hover:bg-surface"}`}>
          <TandemMark />
          {badge(needs, "absolute -top-space-1 -right-space-1")}
        </button>
        <button type="button" aria-label="Search" title="Search ⌘K" onClick={onSearch} className={icon}>
          <Search size={16} aria-hidden="true" />
        </button>
        <button type="button" aria-label="New chat" title="New chat ⌘N" onClick={() => onNewChat(null)} className={icon}>
          <SquarePen size={16} aria-hidden="true" />
        </button>
        <button type="button" aria-label="Tandem Bot" title="Tandem Bot" aria-current={atBot ? "page" : undefined} onClick={onBot} className={`${tile} ${atBot ? "bg-accent-bg" : "text-ink-2 hover:bg-surface"}`}>
          <BotMessageSquare size={16} aria-hidden="true" />
        </button>
        {line}
        {projects.map((project) => (
          <button
            key={project.id}
            type="button"
            aria-label={named(project.name, waitingIn(project.id))}
            title={project.name}
            aria-current={here(project.id) ? "page" : undefined}
            onClick={() => onNewChat(project.id)}
            className={`${tile} font-semibold ${project.id === projectId && !atHome ? "bg-primary text-on-primary" : "border border-line bg-surface"}`}
          >
            {project.name.slice(0, 1).toUpperCase()}
            {badge(waitingIn(project.id), "absolute -top-space-1 -right-space-1")}
          </button>
        ))}
        <button type="button" aria-label="Add project folder" title="Add project folder" onClick={onAddProject} className={icon}>
          <Plus size={16} aria-hidden="true" />
        </button>
        {line}
        {chats(null).map((session) => (
          <ChatIcon key={session.id} session={session} current={session.id === sessionId} onOpen={() => onOpen(session)} onPreview={onPreview} />
        ))}
        <div className="mt-auto flex flex-col items-center gap-space-2 pt-space-4 [&_section]:left-[80px]">
          <button type="button" aria-label="Expand sidebar" title="Expand sidebar" onClick={() => onMini(false)} className={icon}>
            <PanelLeft size={16} aria-hidden="true" />
          </button>
          {monitor}
          <button type="button" aria-label="Settings" title="Settings ⌘," onClick={onSettings} className={icon}>
            <Settings size={16} aria-hidden="true" />
          </button>
        </div>
      </nav>
    );
  }
  return (
    <nav aria-label="Conversations" className="flex w-[240px] shrink-0 flex-col gap-space-1 overflow-y-auto border-r border-line bg-ground px-space-2 pb-space-2">
      {/* Room for the window buttons of the desktop shell. */}
      <div data-tauri-drag-region className="flex h-[48px] shrink-0 items-center justify-end">
        <button type="button" aria-label="Minimize sidebar" title="Minimize sidebar" onClick={() => onMini(true)} className="flex size-[26px] items-center justify-center text-ink-2">
          <PanelLeft size={16} aria-hidden="true" />
        </button>
      </div>
      <Row current={atHome} label={homeName} onClick={onHome}>
        <TandemMark />
        Home
        {badge(needs, "ml-auto")}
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
      <Row current={atBot} label="Tandem Bot" onClick={onBot}>
        <BotMessageSquare size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Tandem Bot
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
          <Row current={here(project.id)} label={named(project.name, waitingIn(project.id))} onClick={() => onNewChat(project.id)}>
            <Folder size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
            <span className="truncate">{project.name}</span>
            {badge(waitingIn(project.id), "ml-auto")}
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
