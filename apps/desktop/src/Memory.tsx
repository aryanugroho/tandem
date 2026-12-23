import type { Memory, MemoryKind, Project } from "@tandem/store";
import { FileText, Pencil, Plus, Scale, Search, Trash, User } from "@wonderblok/icons/react";
import { type KeyboardEvent, useCallback, useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { clock } from "./view.ts";

const kinds: Record<MemoryKind, { label: string; plural: string; icon: typeof Scale; chip: string }> = {
  decision: { label: "Decision", plural: "Decisions", icon: Scale, chip: "bg-accent-bg text-accent" },
  fact: { label: "Fact", plural: "Facts", icon: FileText, chip: "border border-line text-ink-2" },
  preference: { label: "Preference", plural: "Preferences", icon: User, chip: "bg-ok-bg text-ok" },
};

function from(entry: Memory): string {
  const day = new Date(entry.at).toDateString();
  const when = day === new Date().toDateString()
    ? `today ${clock(entry.at)}`
    : new Date(entry.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const source = entry.source === "you" ? "You added this" : entry.source ? `From ${entry.source}` : "Added in the file";
  return `${source} · ${when}`;
}

// Decisions are referred to by their number.
const shown = (entry: Memory) => (entry.kind === "decision" && /^\d+$/.test(entry.id) ? `${entry.id} · ${entry.text}` : entry.text);

function Editor({ start, onSave, onCancel }: { start: string; onSave(text: string): void; onCancel(): void }) {
  const [text, setText] = useState(start);
  const save = () => text.trim() && onSave(text);
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Enter" && event.metaKey) save();
    if (event.key === "Escape") onCancel();
  };
  return (
    <div className="flex flex-col items-start gap-space-3">
      <textarea
        aria-label="Memory text"
        autoFocus
        value={text}
        maxLength={1000}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={keys}
        rows={2}
        className="w-full rounded-radius-md border border-accent bg-surface p-space-2"
      />
      <div className="flex gap-space-2">
        <button type="button" onClick={save} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
          Save ⌘↵
        </button>
        <button type="button" onClick={onCancel} className="h-[28px] px-space-3">
          Cancel
        </button>
      </div>
    </div>
  );
}

type Props = { client: Client; project: Project; onError(cause: unknown): void };

export function MemoryTab({ client, project, onError }: Props) {
  const [entries, setEntries] = useState<Memory[] | null>(null);
  const [kind, setKind] = useState<MemoryKind | null>(null);
  const [query, setQuery] = useState("");
  // The id of the entry being edited, or "" while adding one.
  const [editing, setEditing] = useState<string | null>(null);
  const load = useCallback(() => client.memory(project.id).then(setEntries, onError), [client, project.id, onError]);
  useEffect(() => {
    void load();
    // The files can be edited outside the app.
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  const done = (action: Promise<unknown>) => void action.then(() => (setEditing(null), load()), onError);

  const all = entries ?? [];
  const found = all.filter((entry) => (kind === null || entry.kind === kind) && shown(entry).toLowerCase().includes(query.toLowerCase()));
  const tab = (value: MemoryKind | null, label: string, count: number) => (
    <button
      key={label}
      type="button"
      aria-pressed={kind === value}
      onClick={() => setKind(value)}
      className={`h-[26px] rounded-radius-md px-space-3 ${kind === value ? "bg-field font-semibold" : "text-ink-2"}`}
    >
      {label} {count}
    </button>
  );
  const add = (
    <button type="button" onClick={() => setEditing("")} className="flex h-[28px] items-center gap-space-1 rounded-radius-md px-space-2">
      <Plus size={14} aria-hidden="true" />
      Add a fact
    </button>
  );
  const adding = editing === "" && (
    <div className="rounded-radius-ml border border-line bg-surface p-space-3">
      <Editor start="" onSave={(text) => done(client.addMemory(project.id, text))} onCancel={() => setEditing(null)} />
    </div>
  );

  if (entries === null) return <p className="text-ink-2">Loading memory…</p>;
  if (all.length === 0) {
    return (
      adding || (
        <div className="flex flex-col items-center gap-space-2 rounded-radius-ml border border-line bg-surface p-space-6 text-center">
          <h3 className="text-ui-strong">Nothing remembered yet</h3>
          <p className="text-ink-2">Decisions and facts from chats land here once you keep them.</p>
          {add}
        </div>
      )
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-space-2">
        <label className="flex h-[32px] min-w-[200px] flex-1 items-center gap-space-2 rounded-radius-md border border-line px-space-2">
          <Search size={14} className="text-ink-2" aria-hidden="true" />
          <input
            aria-label="Search memory"
            placeholder="Search memory"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="w-full bg-transparent outline-none"
          />
        </label>
        <div className="flex gap-space-1 rounded-radius-ml bg-bg p-space-1">
          {tab(null, "All", all.length)}
          {(Object.keys(kinds) as MemoryKind[]).map((value) => tab(value, kinds[value].plural, all.filter((entry) => entry.kind === value).length))}
        </div>
      </div>
      <div className="flex justify-end">{add}</div>
      {adding}
      {found.length === 0 ? (
        <p className="rounded-radius-ml border border-line bg-surface p-space-3 text-ink-2">Nothing matches.</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-radius-ml border border-line bg-surface">
          {found.map((entry) => {
            const { icon: Icon, label, chip } = kinds[entry.kind];
            const meta = (
              <p className="flex items-center gap-space-2 text-ui-meta text-ink-2">
                <span className={`rounded-radius-full px-space-2 ${chip}`}>{label}</span>
                {from(entry)}
              </p>
            );
            return (
              <li key={entry.id} className={`flex items-start gap-space-3 p-space-3 ${editing === entry.id ? "bg-bg" : ""}`}>
                <Icon size={14} className="mt-[2px] shrink-0 text-ink-2" aria-hidden="true" />
                {editing === entry.id ? (
                  <div className="flex flex-1 flex-col gap-space-2">
                    {meta}
                    <Editor start={entry.text} onSave={(text) => done(client.editMemory(project.id, entry.id, text))} onCancel={() => setEditing(null)} />
                  </div>
                ) : (
                  <>
                    <div className="selectable flex min-w-0 flex-1 flex-col gap-space-1">
                      <p className="break-words">{shown(entry)}</p>
                      {meta}
                    </div>
                    <button type="button" aria-label={`Edit: ${entry.text}`} onClick={() => setEditing(entry.id)} className="flex size-[28px] items-center justify-center text-ink-2">
                      <Pencil size={14} />
                    </button>
                    <button type="button" aria-label={`Remove: ${entry.text}`} onClick={() => done(client.removeMemory(project.id, entry.id))} className="flex size-[28px] items-center justify-center text-ink-2">
                      <Trash size={14} />
                    </button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-ui-meta text-ink-2">
        Stored as Markdown in ~/Tandem/projects/{project.name}/memory. Edits here and in the files stay in sync.
      </p>
    </>
  );
}
