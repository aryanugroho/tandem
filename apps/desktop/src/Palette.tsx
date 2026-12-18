import type { Artifact, SearchResults } from "@tandem/core";
import type { Project } from "@tandem/store";
import { Brain, Code, FileText, MessageCircle, Plus, Search, Split } from "@wonderblok/icons/react";
import { type KeyboardEvent, type ReactNode, useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { StateIcon, stateLabel } from "./parts.tsx";
import { ago, type ThreadState } from "./view.ts";
import { Companion } from "./Companion.tsx";

const filters = [
  ["all", "All projects"],
  ["project", "This project"],
  ["chats", "Chats"],
  ["threads", "Threads"],
  ["artifacts", "Artifacts"],
  ["files", "Files"],
  ["memory", "Memory"],
] as const;
type Filter = (typeof filters)[number][0];

type Row = { id: string; group: string; icon: ReactNode; title: string; meta: string; open(): void };

type Props = {
  client: Client;
  projects: Project[];
  /** Where the user is, for "This project" and the lists to jump to. */
  projectId: string | null;
  sessionId: string | null;
  onClose(): void;
  onChat(sessionId: string, projectId: string | null): void;
  onThread(sessionId: string, projectId: string | null, threadId: string): void;
  onMemory(projectId: string): void;
  onProject(projectId: string): void;
  onAddProject(): void;
  onStart(query: string): void;
  onError(cause: unknown): void;
};

const icon = (node: ReactNode) => <span className="flex size-[16px] shrink-0 items-center justify-center text-ink-2">{node}</span>;

/** ⌘K: finds anything, and with nothing typed lists where to jump. */
export function Palette({ client, projects, projectId, sessionId, onClose, onChat, onThread, onMemory, onProject, onAddProject, onStart, onError }: Props) {
  const [typed, setTyped] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [answer, setAnswer] = useState<{ query: string; scope: string | null; data: SearchResults } | null>(null);
  const [active, setActive] = useState(0);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  // Listed once per opening: it walks folders, and typing only narrows it.
  useEffect(
    () =>
      void client.artifacts().then((found) => {
        setArtifacts(found);
        // Rows moved, so the one picked by place is another one now.
        setActive(0);
      }, onError),
    [client, onError],
  );
  const query = typed.trim();
  const scope = query && filter === "project" ? projectId : null;

  useEffect(() => {
    // Leaving the query stops the daemon's work on it.
    const left = new AbortController();
    // A pause in typing, so that files are not read at every letter.
    const timer = setTimeout(
      () =>
        void client.search(query, scope, left.signal).then(
          (next) => {
            if (left.signal.aborted) return;
            setAnswer({ query, scope, data: next });
            setActive(0);
          },
          (cause) => left.signal.aborted || onError(cause),
        ),
      query ? 150 : 0,
    );
    return () => {
      left.abort();
      clearTimeout(timer);
    };
  }, [client, query, scope, onError]);

  // The lists to jump to are not results: wait for the first answer to what was typed.
  const found = answer && (!query || answer.query) ? answer.data : null;
  // Results of what was typed before stay on screen, but ↵ waits for the ones asked for now.
  const fresh = answer?.query === query && answer.scope === scope;
  const now = Date.now();
  const nameOf = (id: string | null) => projects.find((project) => project.id === id)?.name ?? "No project";
  const here = projects.find((project) => project.id === projectId);
  const then = (act: () => void) => () => {
    onClose();
    act();
  };

  const chatRow = (group: string, chat: SearchResults["chats"][number], meta: string): Row => ({
    id: `chat ${chat.sessionId}`,
    group,
    icon: icon(<MessageCircle size={14} aria-hidden="true" />),
    title: chat.title,
    meta,
    open: then(() => onChat(chat.sessionId, chat.projectId)),
  });
  const threadRow = (group: string, thread: SearchResults["threads"][number], meta: string): Row => ({
    id: `thread ${thread.id}`,
    group,
    icon: <StateIcon state={thread.status as ThreadState} />,
    title: thread.title,
    meta,
    open: then(() => onThread(thread.sessionId, thread.projectId, thread.id)),
  });

  const results = (next: SearchResults): Row[] => {
    const wanted = (kind: Filter) => filter === "all" || filter === "project" || filter === kind;
    return [
      ...(wanted("threads") ? next.threads.map((thread) => threadRow("Threads", thread, `${stateLabel(thread.status as ThreadState).toLowerCase()} · ${nameOf(thread.projectId)}`)) : []),
      ...(wanted("chats") ? next.chats.map((chat) => chatRow("Chats", chat, `${nameOf(chat.projectId)} · ${ago(chat.at, now)}`)) : []),
      ...(wanted("artifacts") && query.length > 1
        ? artifacts
            .filter((each) => (!scope || each.projectId === scope) && each.title.toLowerCase().includes(query.toLowerCase()))
            .slice(0, 8)
            .map((each) => ({
              id: `artifact ${each.path}`,
              group: "Artifacts",
              icon: icon(<FileText size={14} aria-hidden="true" />),
              title: each.title,
              meta: `${nameOf(each.projectId)} · ${ago(each.at, now)}`,
              open: then(() => void client.revealArtifact(each.path).catch(onError)),
            }))
        : []),
      ...(wanted("files")
        ? next.files.map((file) => ({
            id: `file ${file.root}/${file.path}`,
            group: "Files",
            icon: icon(<Code size={14} aria-hidden="true" />),
            title: file.path,
            meta: `${nameOf(file.projectId)}${file.line ? ` · line ${file.line}` : ""}`,
            open: then(() => void client.revealFile(file.projectId, `${file.root}/${file.path}`).catch(onError)),
          }))
        : []),
      ...(wanted("memory")
        ? next.memory.map((entry, index) => ({
            id: `memory ${index}`,
            group: "Memory",
            icon: icon(<Brain size={14} aria-hidden="true" />),
            title: entry.text,
            meta: `${nameOf(entry.projectId)} · ${ago(entry.at, now)}`,
            open: then(() => onMemory(entry.projectId)),
          }))
        : []),
    ];
  };

  const places = (next: SearchResults): Row[] => {
    const elsewhere = next.chats.filter((chat) => chat.projectId !== projectId || !here);
    return [
      ...(here
        ? [
            ...next.threads
              .filter((thread) => thread.projectId === here.id)
              .slice(0, 5)
              .map((thread) => threadRow(`Threads in ${here.name}`, thread, ago(thread.at, now))),
            ...next.chats
              .filter((chat) => chat.projectId === here.id)
              .slice(0, 8)
              .map((chat) => chatRow(`Chats in ${here.name}`, chat, chat.sessionId === sessionId ? "here" : ago(chat.at, now))),
          ]
        : []),
      ...elsewhere.slice(0, 5).map((chat) => chatRow(here ? "Recent in other projects" : "Recent chats", chat, nameOf(chat.projectId))),
    ];
  };

  const rows = !found ? [] : query ? results(found) : places(found);
  if (query) {
    rows.push({
      id: "start",
      group: "Actions",
      icon: icon(<Split size={14} aria-hidden="true" />),
      title: `Start threads on “${query}”`,
      meta: "⌘↵",
      open: then(() => onStart(query)),
    });
  }
  const groups = [...new Set(rows.map((row) => row.group))];
  const current = Math.min(active, rows.length - 1);

  const keys = (event: KeyboardEvent) => {
    if (event.key === "Escape") return onClose();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      return setActive((current + step + rows.length) % rows.length);
    }
    if (event.key === "Enter") {
      event.preventDefault();
      // The action, when there is one, is the last row.
      if (event.metaKey && query) return rows.at(-1)!.open();
      return fresh ? rows[current]?.open() : undefined;
    }
    if (event.key === "Tab" && query) {
      event.preventDefault();
      const usable = filters.map(([id]) => id).filter((id) => id !== "project" || here);
      const step = event.shiftKey ? -1 : 1;
      setFilter(usable[(usable.indexOf(filter) + step + usable.length) % usable.length]!);
    }
  };

  return (
    <div className="fixed inset-0 z-30 flex items-start justify-center bg-shadow px-space-3 pt-[110px]" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Search" onKeyDown={keys} className="flex max-h-[75vh] w-full max-w-[600px] flex-col overflow-hidden rounded-radius-ml bg-surface shadow-xl">
        <div className="flex items-center gap-space-2 px-space-4 py-space-3">
          <Search size={16} className="shrink-0 text-ink-2" aria-hidden="true" />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={rows[current] && `palette ${current}`}
            aria-label="Search"
            value={typed}
            placeholder="Jump to a project, chat or thread"
            onChange={(event) => setTyped(event.target.value)}
            className="min-w-0 flex-1 bg-transparent text-ui-heading outline-none"
          />
          <button type="button" onClick={onClose} className="shrink-0 text-ui-meta text-ink-2">
            esc
          </button>
        </div>
        {query && (
          <div role="group" aria-label="Filter" className="flex flex-wrap gap-space-1 px-space-4 pb-space-3">
            {filters.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                disabled={id === "project" && !here}
                onClick={() => setFilter(id)}
                className={`h-[24px] rounded-radius-full border px-space-3 text-ui-meta disabled:opacity-40 ${filter === id ? "border-accent-bg bg-accent-bg text-accent" : "border-line text-ink-2"}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="min-h-0 overflow-y-auto border-t border-line p-space-2">
          {!query && (
            <div className="flex flex-col gap-space-2 px-space-2 py-space-2">
              <p className="text-ui-label text-ink-2">Projects{projects.length > 0 && " · ⌘1 to ⌘9"}</p>
              <div className="flex gap-space-4 overflow-x-auto">
                {projects.map((project) => (
                  <button key={project.id} type="button" onClick={then(() => onProject(project.id))} className="flex w-[72px] shrink-0 flex-col items-center gap-space-1">
                    <span aria-hidden="true" className={`flex size-[48px] items-center justify-center rounded-radius-md font-semibold ${project.id === projectId ? "bg-primary text-on-primary" : "border border-line"}`}>
                      {project.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="w-full truncate text-ui-meta">{project.name}</span>
                  </button>
                ))}
                <button type="button" aria-label="Add project folder" onClick={then(onAddProject)} className="flex w-[72px] shrink-0 flex-col items-center gap-space-1">
                  <span className="flex size-[48px] items-center justify-center rounded-radius-md border border-line">
                    <Plus size={16} aria-hidden="true" />
                  </span>
                  <span className="text-ui-meta">Add</span>
                </button>
              </div>
            </div>
          )}
          <div role="listbox" id="palette-results" aria-label="Results">
            {groups.map((group) => (
              <div key={group} role="group" aria-label={group}>
                <p className="px-space-2 pt-space-3 pb-space-1 text-ui-label text-ink-2" aria-hidden="true">
                  {group}
                </p>
                {rows.map(
                  (row, index) =>
                    row.group === group && (
                      <button
                        key={row.id}
                        id={`palette ${index}`}
                        type="button"
                        role="option"
                        aria-selected={index === current}
                        tabIndex={-1}
                        ref={(node) => void (index === current && node?.scrollIntoView?.({ block: "nearest" }))}
                        onMouseMove={() => setActive(index)}
                        onClick={row.open}
                        className={`flex h-[32px] w-full items-center gap-space-2 rounded-radius-md px-space-2 text-left ${index === current ? "bg-accent-bg" : ""}`}
                      >
                        {row.icon}
                        <span className="min-w-0 flex-1 truncate">{row.title}</span>
                        <span className="shrink-0 text-ui-meta text-ink-2">{row.meta}</span>
                        {index === current && <span className="shrink-0 text-ui-meta text-ink-2" aria-hidden="true">↵</span>}
                      </button>
                    ),
                )}
              </div>
            ))}
          </div>
          {fresh && query && rows.length === 1 && (
            <p className="flex items-center gap-space-2 px-space-2 py-space-2 text-ink-2">
              <Companion mood="ask" size={32} />
              Nothing matches “{query}”.
            </p>
          )}
          {!found && <p role="status" className="px-space-2 py-space-2 text-ink-2">Searching…</p>}
        </div>
        <p className="flex gap-space-4 border-t border-line px-space-4 py-space-2 text-ui-meta text-ink-2" aria-hidden="true">
          <span>↑↓ move</span>
          <span>↵ open</span>
          {query && <span>⌘↵ act</span>}
          {query && <span>tab filter</span>}
        </p>
      </div>
    </div>
  );
}
