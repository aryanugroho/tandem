import type { Project, SessionSummary } from "@tandem/store";
import { BotMessageSquare, ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleX, Folder, LoaderCircle, MessageCircle, Plus, Search, Settings, SquarePen } from "@wonderblok/icons/react";
import { type ReactNode, useRef, useState } from "react";
import type { ActiveChat } from "./active.ts";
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
  /** The chats in which something is going on, whatever their project. They are listed there instead of in it. */
  active: ActiveChat[];
  /** Cards from Tandem Bot that have not been dismissed. */
  news: number;
  /** Only icons, to leave the room to the conversation. */
  mini: boolean;
  /** What a chat last said, for the card that shows when its icon is pointed at. */
  onPreview(sessionId: string): Promise<Preview>;
  onHome(): void;
  atBot: boolean;
  onBot(): void;
  onSearch(): void;
  onNewChat(projectId: string | null): void;
  onOpen(session: SessionSummary): void;
  onSettings(): void;
  /** What is left of the plans: a card above Settings, or only a gauge beside it. */
  monitor: ReactNode;
  monitorIsCard: boolean;
};

export type Preview = { text: string; count: number };

const badge = (count: number, place: string) =>
  count > 0 && (
    <span className={`rounded-radius-full bg-warn-bg px-space-2 text-ui-meta text-warn-ink ${place}`} aria-hidden="true">
      {count}
    </span>
  );

const tile = "relative flex size-[32px] shrink-0 items-center justify-center rounded-radius-md";

const states = {
  running: { icon: <LoaderCircle size={16} className="shrink-0 animate-[spin_3.2s_linear_infinite] text-accent" aria-hidden="true" />, dot: "bg-accent", said: "working" },
  waiting: { icon: <CircleAlert size={16} className="shrink-0 text-warn" aria-hidden="true" />, dot: "bg-warn", said: "waiting on you" },
  done: { icon: <CircleCheck size={16} className="shrink-0 text-ok" aria-hidden="true" />, dot: "bg-ok", said: "done, not opened yet" },
  failed: { icon: <CircleX size={16} className="shrink-0 text-danger" aria-hidden="true" />, dot: "bg-danger", said: "stopped by an error" },
};

/** A chat as an icon: pointing at it, or tabbing to it, says what it is about. */
function ChatIcon({ session, state, current, onOpen, onPreview }: { session: SessionSummary; state?: ActiveChat["state"]; current: boolean; onOpen(): void; onPreview: Props["onPreview"] }) {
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
        aria-label={state ? `${session.title}, ${states[state].said}` : session.title}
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
        className={`${tile} ${current ? "bg-accent-bg" : "text-ink-2 hover:bg-bg"}`}
      >
        <MessageCircle size={16} aria-hidden="true" />
        {state && <span aria-hidden="true" className={`absolute top-0 right-0 size-[8px] rounded-radius-full ${states[state].dot}`} />}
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

// The full sidebar is as wide as it was last dragged.
const widthKey = "tandem.sidebarWidth";
const usualWidth = 248;
const within = (width: number) => Math.min(420, Math.max(200, Math.round(width)));
const storedWidth = () => within(Number(localStorage.getItem(widthKey)) || usualWidth);

/** Puts a handle on the sidebar's edge: drag it, use the arrow keys, or double-click for the usual width. */
export function Resizable({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState(storedWidth);
  const from = useRef<{ x: number; width: number } | null>(null);
  // In a small window it shows narrower than what was kept: moving starts from what shows.
  const shown = () => Math.min(width, Math.max(200, window.innerWidth * 0.3));
  const keep = (next: number) => {
    setWidth(within(next));
    localStorage.setItem(widthKey, String(within(next)));
  };
  return (
    // Never so wide that a small window has no room left for the chat.
    <div className="relative flex max-w-[30vw] min-w-[200px] shrink-0" style={{ width }}>
      {children}
      <div
        role="separator"
        aria-label="Sidebar width"
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-valuemin={200}
        aria-valuemax={420}
        tabIndex={0}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          from.current = { x: event.clientX, width: shown() };
        }}
        onPointerMove={(event) => from.current && setWidth(within(from.current.width + event.clientX - from.current.x))}
        onLostPointerCapture={() => {
          from.current = null;
          keep(width);
        }}
        onDoubleClick={() => keep(usualWidth)}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") keep(shown() - 16);
          if (event.key === "ArrowRight") keep(shown() + 16);
        }}
        className="absolute top-0 -right-[3px] z-[1] h-full w-[6px] cursor-col-resize hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
      />
    </div>
  );
}

// Which sections and project folders are folded away: "projects", "chats" or a project's id.
const closedKey = "tandem.closedSections";
function storedClosed(): string[] {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(closedKey) ?? "[]");
    return Array.isArray(found) ? found : [];
  } catch {
    // Edited by hand: everything open.
    return [];
  }
}

const shortcut = "ml-auto font-sans text-ui-meta font-normal text-ink-2";

function Row({ current, label, onClick, children }: { current: boolean; label?: string; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={current ? "page" : undefined}
      onClick={onClick}
      className={`flex h-[32px] w-full shrink-0 items-center gap-space-2 rounded-radius-md pr-space-2 pl-[24px] text-left ${current ? "bg-accent-bg font-semibold" : "hover:bg-bg"}`}
    >
      {children}
    </button>
  );
}

export function Sidebar({ projects, sessions, projectId, sessionId, onAddProject, atHome, waiting, active, news, mini, onPreview, onHome, atBot, onBot, onSearch, onNewChat, onOpen, onSettings, monitor, monitorIsCard }: Props) {
  const needs = waiting.length;
  const waitingIn = (id: string) => waiting.filter((each) => each === id).length;
  const named = (name: string, count: number) => (count ? `${name}, ${count} waiting` : name);
  const homeName = named("Home", needs);
  const here = (id: string) => !atHome && sessionId === null && id === projectId;
  const chats = (id: string | null) => sessions.filter((session) => session.projectId === id && !active.some((each) => each.session.id === session.id));
  const botName = news ? `Tandem Bot, ${news} new` : "Tandem Bot";
  const [closed, setClosed] = useState(storedClosed);
  const open = (id: string) => !closed.includes(id);
  const fold = (id: string) => {
    const next = open(id) ? [...closed, id] : closed.filter((each) => each !== id);
    setClosed(next);
    localStorage.setItem(closedKey, JSON.stringify(next));
  };
  const chevron = (id: string) => (open(id) ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />);
  const section = (id: string, title: string) => (
    <button type="button" aria-expanded={open(id)} onClick={() => fold(id)} className="flex min-w-0 flex-1 items-center gap-space-1 rounded-radius-md px-space-2 py-space-1 text-left text-ui-label text-ink-2 hover:bg-bg">
      {chevron(id)}
      {title}
    </button>
  );
  const chatRow = (session: SessionSummary) => (
    <Row key={session.id} current={session.id === sessionId} onClick={() => onOpen(session)}>
      <MessageCircle size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
      <span className="truncate">{session.title}</span>
    </Row>
  );
  if (mini) {
    const icon = `${tile} text-ink-2 hover:bg-bg`;
    const line = <span aria-hidden="true" className="my-space-1 h-px w-[32px] shrink-0 bg-line" />;
    return (
      <nav aria-label="Conversations" className="flex min-h-0 flex-1 flex-col items-center gap-space-2 overflow-y-auto pt-space-1 pb-space-2">
        <button type="button" aria-label={homeName} aria-current={atHome ? "page" : undefined} onClick={onHome} className={`${tile} ${atHome ? "bg-accent-bg" : "hover:bg-bg"}`}>
          <TandemMark />
          {badge(needs, "absolute -top-space-1 -right-space-1")}
        </button>
        <button type="button" aria-label="Search" title="Search ⌘K" onClick={onSearch} className={icon}>
          <Search size={16} aria-hidden="true" />
        </button>
        <button type="button" aria-label="New chat" title="New chat ⌘N" onClick={() => onNewChat(null)} className={icon}>
          <SquarePen size={16} aria-hidden="true" />
        </button>
        <button type="button" aria-label={botName} title="Tandem Bot" aria-current={atBot ? "page" : undefined} onClick={onBot} className={`${tile} ${atBot ? "bg-accent-bg" : "text-ink-2 hover:bg-bg"}`}>
          <BotMessageSquare size={16} aria-hidden="true" />
          {badge(news, "absolute -top-space-1 -right-space-1")}
        </button>
        {line}
        {active.map(({ session, state }) => (
          <ChatIcon key={session.id} session={session} state={state} current={session.id === sessionId} onOpen={() => onOpen(session)} onPreview={onPreview} />
        ))}
        {active.length > 0 && line}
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
          {monitor}
          <button type="button" aria-label="Settings" title="Settings ⌘," onClick={onSettings} className={icon}>
            <Settings size={16} aria-hidden="true" />
          </button>
        </div>
      </nav>
    );
  }
  return (
    <nav aria-label="Conversations" className="flex min-h-0 flex-1 flex-col gap-space-1 overflow-y-auto px-space-2 pb-space-2">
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
      <Row current={atBot} label={botName} onClick={onBot}>
        <BotMessageSquare size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        Tandem Bot
        {badge(news, "ml-auto")}
      </Row>
      {active.length > 0 && (
        <section aria-label="Active" className="mt-space-4 flex flex-col">
          <h2 className="flex items-center py-space-1 pr-space-2 pl-[24px] text-ui-label text-ink-2">
            Active
            <span className="ml-auto text-ui-meta font-normal">{active.length}</span>
          </h2>
          {active.map(({ session, state, about, when }) => (
            <button
              key={session.id}
              type="button"
              aria-current={session.id === sessionId ? "page" : undefined}
              onClick={() => onOpen(session)}
              className={`flex min-h-[48px] w-full shrink-0 items-center gap-space-2 rounded-radius-md py-space-1 pr-space-2 pl-[24px] text-left ${session.id === sessionId ? "bg-accent-bg" : "hover:bg-bg"}`}
            >
              {states[state].icon}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={`truncate ${session.id === sessionId ? "font-semibold" : ""}`}>{session.title}</span>
                <span className={`truncate text-ui-meta ${state === "waiting" ? "text-warn-ink" : session.id === sessionId ? "" : "text-ink-2"}`}>{about}</span>
              </span>
              <span className={`shrink-0 text-ui-meta ${session.id === sessionId ? "" : "text-ink-2"}`}>{when}</span>
            </button>
          ))}
        </section>
      )}
      <div className="mt-space-4 flex items-center gap-space-1 pr-space-2">
        {section("projects", "Projects")}
        <button type="button" aria-label="Add project folder" onClick={onAddProject} className="flex size-[20px] items-center justify-center text-ink-2">
          <Plus size={14} />
        </button>
      </div>
      {open("projects") && projects.length === 0 && <p className="px-space-2 text-ui-meta text-ink-2">No projects yet</p>}
      {open("projects") &&
        projects.map((project) => (
          <div key={project.id}>
            <div className="relative">
              <Row current={here(project.id)} label={named(project.name, waitingIn(project.id))} onClick={() => onNewChat(project.id)}>
                <Folder size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
                <span className="truncate">{project.name}</span>
                {badge(waitingIn(project.id), "ml-auto")}
              </Row>
              {chats(project.id).length > 0 && (
                <button type="button" aria-label={`Chats of ${project.name}`} aria-expanded={open(project.id)} onClick={() => fold(project.id)} className="absolute inset-y-0 left-0 flex w-[24px] items-center justify-center text-ink-2">
                  {chevron(project.id)}
                </button>
              )}
            </div>
            {open(project.id) && <div className="pl-[20px]">{chats(project.id).map(chatRow)}</div>}
          </div>
        ))}
      <div className="mt-space-4 flex">{section("chats", "Chats")}</div>
      {open("chats") && chats(null).map(chatRow)}
      <div className={`mt-auto flex gap-space-1 pt-space-4 ${monitorIsCard ? "flex-col-reverse gap-space-2" : "items-center"}`}>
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
