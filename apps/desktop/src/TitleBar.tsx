import type { FoundChat, Project } from "@tandem/store";
import { ArrowLeft, ArrowRight, History, PanelLeft } from "@wonderblok/icons/react";
import { type ReactNode, useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { useDismiss } from "./parts.tsx";

export function BarButton({ label, title = label, pressed, expanded, disabled, onClick, children }: { label: string; title?: string; pressed?: boolean; expanded?: boolean; disabled?: boolean; onClick?: (() => void) | undefined; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      aria-pressed={pressed}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
      className={`flex size-[28px] shrink-0 items-center justify-center rounded-radius-md disabled:opacity-40 ${pressed || expanded ? "bg-pressed" : "text-ink-2 not-disabled:hover:bg-bg"}`}
    >
      {children}
    </button>
  );
}

const shownChats = 10;

/** The chats that were last active, to jump to one of them. */
function Recent({ client, projects, current, onOpen, onError }: { client: Client; projects: Project[]; current: string | null; onOpen(chat: FoundChat): void; onError(cause: unknown): void }) {
  const [chats, setChats] = useState<FoundChat[]>();
  const box = useDismiss<HTMLDivElement>(chats !== undefined, () => setChats(undefined));
  useEffect(() => {
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setChats(undefined);
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  const toggle = () => {
    if (chats) return setChats(undefined);
    void client.search("", null).then((found) => setChats(found.chats.slice(0, shownChats)), onError);
  };
  return (
    <div ref={box}>
      <BarButton label="Recent chats" expanded={chats !== undefined} onClick={toggle}>
        <History size={16} aria-hidden="true" />
      </BarButton>
      {chats && (
        <section aria-label="Recent chats" className="fixed top-[42px] left-[80px] z-20 flex w-[320px] max-w-[calc(100vw-96px)] flex-col rounded-radius-ml border border-line bg-surface p-space-1 shadow-lg">
          <h2 className="px-space-2 py-space-1 text-ui-label text-ink-2">Recent chats</h2>
          {chats.length === 0 && <p className="px-space-2 py-space-1 text-ink-2">No chats yet</p>}
          {chats.map((chat) => (
            <button
              key={chat.sessionId}
              type="button"
              aria-current={chat.sessionId === current ? "page" : undefined}
              onClick={() => {
                setChats(undefined);
                onOpen(chat);
              }}
              className={`flex h-[32px] shrink-0 items-center gap-space-2 rounded-radius-md px-space-2 text-left ${chat.sessionId === current ? "bg-accent-bg font-semibold" : "hover:bg-bg"}`}
            >
              <span className="min-w-0 flex-1 truncate">{chat.title}</span>
              <span className="max-w-[40%] shrink-0 truncate text-ui-meta font-normal text-ink-2">{projects.find((project) => project.id === chat.projectId)?.name}</span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}

type Props = {
  client: Client;
  projects: Project[];
  sessionId: string | null;
  /** The sidebar shows only its icons. */
  mini: boolean;
  /** Undefined where the sidebar has only one size. */
  onMini: (() => void) | undefined;
  back: (() => void) | undefined;
  forward: (() => void) | undefined;
  onOpen(chat: FoundChat): void;
  onError(cause: unknown): void;
};

/** The buttons next to the window's own: the sidebar, recent chats, back and forward. */
export function WindowControls({ client, projects, sessionId, mini, onMini, back, forward, onOpen, onError }: Props) {
  const fold = mini ? "Expand sidebar" : "Minimize sidebar";
  return (
    <div role="group" aria-label="Window" className="flex shrink-0 items-center gap-[2px]">
      <BarButton label={fold} title={`${fold} ⌘B`} disabled={!onMini} onClick={onMini}>
        <PanelLeft size={16} aria-hidden="true" />
      </BarButton>
      <Recent client={client} projects={projects} current={sessionId} onOpen={onOpen} onError={onError} />
      <BarButton label="Go back" title="Back ⌘[" disabled={!back} onClick={back}>
        <ArrowLeft size={16} aria-hidden="true" />
      </BarButton>
      <BarButton label="Go forward" title="Forward ⌘]" disabled={!forward} onClick={forward}>
        <ArrowRight size={16} aria-hidden="true" />
      </BarButton>
    </div>
  );
}
