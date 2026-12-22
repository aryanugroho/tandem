import { CirclePause, Pencil, Play, X } from "@wonderblok/icons/react";
import { useState } from "react";
import { flushSync } from "react-dom";
import type { Queue } from "./api.ts";

const reasons = {
  stopped: "You stopped the coordinator.",
  failed: "The last answer failed.",
  removed: "The next message's agent was removed. Delete that message to go on.",
};

// What had focus goes away with these actions; without this it would drop to the page.
const focusMessage = () => document.querySelector<HTMLElement>('textarea[aria-label="Message"]')!.focus();

type Props = {
  queue: Queue;
  /** True once the daemon has taken the change. */
  onSave(id: string, text: string): Promise<boolean>;
  onRemove(id: string): void;
  onResume(): void;
};

/** The messages waiting for the coordinator, above the composer. */
export function QueueCard({ queue, onSave, onRemove, onResume }: Props) {
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null);
  const { held, items } = queue;
  // Sent while it was being edited: the words stay here to be copied, and are never sent a second time.
  const gone = editing && !items.some((item) => item.id === editing.id);
  if (!items.length && !gone) return null;
  /** Back from the field to the row's own buttons, unless the user has since gone elsewhere. */
  const close = (row: Element, id: string) => {
    flushSync(() => setEditing((now) => (now?.id === id ? null : now)));
    if (document.activeElement === document.body) row.querySelector("button")?.focus();
  };
  const save = async (row: Element) => {
    const { id, draft } = editing!;
    if (draft.trim() && (await onSave(id, draft))) close(row, id);
  };
  const icon = "flex size-[28px] shrink-0 items-center justify-center rounded-radius-md text-ink-2 hover:bg-bg";
  const button = "h-[28px] shrink-0 rounded-radius-md px-space-3";
  return (
    <section aria-label="Queued messages" className="flex w-full flex-col overflow-hidden rounded-radius-ml border border-line bg-surface text-ui-small">
      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-space-2 gap-y-space-1 px-space-3 py-space-2">
          {held && <CirclePause size={16} className="text-warn" aria-hidden="true" />}
          <h2 className={`font-semibold ${held ? "" : "text-ink-2"}`}>
            {held ? "Queue held" : "Queued"} · {items.length}
          </h2>
          {held ? (
            <>
              <p role="status" className="min-w-0 flex-1">
                {reasons[held]} <span className="text-ink-2">Nothing is sent until you resume.</span>
              </p>
              <button
                type="button"
                onClick={() => {
                  focusMessage();
                  onResume();
                }}
                className={`${button} flex items-center gap-space-1 border border-line bg-bg`}>
                <Play size={14} aria-hidden="true" />
                Resume
              </button>
            </>
          ) : (
            <p className="ml-auto text-ink-2">Sent one by one when the coordinator is free</p>
          )}
        </div>
      )}
      <ul className="max-h-[200px] overflow-y-auto">
        {items.map((item) => (
          <li key={item.id} className={`flex min-h-[40px] items-center gap-space-2 border-t border-line px-space-3 ${held ? "" : "first:border-t-0"}`}>
            {editing?.id === item.id ? (
              <form
                className="flex min-w-0 flex-1 items-center gap-space-2 py-space-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  void save(event.currentTarget.closest("li")!);
                }}
              >
                <input
                  aria-label="Queued message"
                  autoFocus
                  value={editing.draft}
                  onChange={(event) => setEditing({ id: item.id, draft: event.target.value })}
                  onKeyDown={(event) => event.key === "Escape" && close(event.currentTarget.closest("li")!, item.id)}
                  className="h-[28px] min-w-0 flex-1 rounded-radius-md border border-line bg-surface px-space-2"
                />
                <button type="button" onClick={(event) => close(event.currentTarget.closest("li")!, item.id)} className={`${button} border border-line bg-bg`}>
                  Cancel
                </button>
                <button type="submit" disabled={!editing.draft.trim()} className={`${button} bg-primary text-on-primary disabled:opacity-40`}>
                  Save
                </button>
              </form>
            ) : (
              <>
                <span title={item.text} className="min-w-0 flex-1 truncate">
                  {item.text}
                </span>
                <button type="button" aria-label={`Edit queued message: ${item.text}`} onClick={() => setEditing({ id: item.id, draft: item.text })} className={icon}>
                  <Pencil size={14} aria-hidden="true" />
                </button>
                <button type="button" aria-label={`Delete queued message: ${item.text}`} onClick={(event) => {
                    const row = event.currentTarget.closest("li")!;
                    const next = (row.nextElementSibling ?? row.previousElementSibling)?.querySelector("button");
                    if (next) next.focus();
                    else focusMessage();
                    onRemove(item.id);
                  }}
                  className={icon}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {gone && (
        <div role="alert" className="flex flex-col gap-space-1 border-t border-line px-space-3 py-space-2">
          <p>That message was already sent, so your edit was not applied. Copy it if you still need it.</p>
          <div className="flex items-center gap-space-2">
            <input aria-label="Your edit" readOnly value={editing.draft} className="h-[28px] min-w-0 flex-1 rounded-radius-md border border-line bg-bg px-space-2" />
            <button
              type="button"
              onClick={() => {
                focusMessage();
                setEditing(null);
              }}
              className={`${button} border border-line bg-bg`}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
