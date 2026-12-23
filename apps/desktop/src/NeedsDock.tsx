import { CircleAlert, Undo2 } from "@wonderblok/icons/react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { Need, Value } from "./dock.ts";

type Props = {
  needs: Need[];
  /** Sends what was picked, one value after the other, through the callers that already answer them. */
  onSend(values: Value[]): void;
};

/** Everything that waits for the user, above the composer, answerable from the keyboard. Dismissing only hides it: the thread keeps waiting. */
export function NeedsDock({ needs, onSend }: Props) {
  const [current, setCurrent] = useState(0);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [saved, setSaved] = useState<Record<string, { label: string; value: Value }>>({});
  const [text, setText] = useState("");
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [undo, setUndo] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  // ⌘J jumps here from anywhere.
  useEffect(() => {
    const jump = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey && !event.altKey && !event.ctrlKey && event.key === "j" && root.current) {
        root.current.focus();
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", jump);
    return () => window.removeEventListener("keydown", jump);
  }, []);
  const ids = new Set(needs.map((need) => need.id));
  const shown = needs.filter((need) => !dismissed.includes(need.id));
  const here = shown[Math.min(current, shown.length - 1)];
  const savedNow = shown.filter((need) => saved[need.id] && ids.has(need.id));
  const gone = dismissed.filter((id) => ids.has(id));
  if (needs.length === 0) return null;

  // The card that was clicked goes away, so the keys stay with the dock.
  const keep = () => root.current?.focus();
  const move = (by: number) => shown.length > 0 && (keep(), setCurrent((Math.min(current, shown.length - 1) + by + shown.length) % shown.length), setText(""));
  const dismiss = () => {
    if (!here) return;
    keep();
    setDismissed([...dismissed, here.id]);
    setUndo(here.id);
    setText("");
  };
  const undoDismiss = () => {
    setDismissed(gone.filter((id) => id !== undo));
    setUndo(null);
  };
  const choice = here ? (text.trim() !== "" && here.freeText ? { label: "Your answer", value: { type: "ask", id: here.id, text: text.trim() } satisfies Value } : picked[here.id] === undefined ? undefined : here.options[picked[here.id]!]) : undefined;
  const others = shown.filter((need) => need.id !== here?.id && !saved[need.id]);
  const save = () => {
    if (!here || !choice) return;
    keep();
    const all = { ...saved, [here.id]: choice };
    // The last one waiting sends everything that was saved, at once.
    if (others.length === 0) {
      onSend(shown.map((need) => all[need.id]!.value));
      setSaved({});
    } else {
      setSaved(all);
      setCurrent(shown.indexOf(others[0]!));
    }
    setText("");
  };
  const keys = (event: KeyboardEvent) => {
    const typing = event.target instanceof HTMLInputElement;
    if (event.metaKey && event.key === "Enter") save();
    else if (event.metaKey && event.key === "Backspace") dismiss();
    else if (event.metaKey && event.key === "z" && undo) undoDismiss();
    else if (event.key === "Escape") root.current?.blur();
    else if (event.key === "Tab" && !event.shiftKey && shown.length > 1) move(1);
    else if (typing) return;
    else if (event.key === "ArrowDown") move(1);
    else if (event.key === "ArrowUp") move(-1);
    else if (/^[1-9]$/.test(event.key) && here && here.options[Number(event.key) - 1]) setPicked({ ...picked, [here.id]: Number(event.key) - 1 });
    else if (event.key === "r" && gone.length > 0) setDismissed(gone.slice(0, -1));
    else return;
    event.preventDefault();
  };
  const small = "h-[28px] rounded-radius-md border border-line bg-surface px-space-3";
  return (
    <section ref={root} tabIndex={-1} aria-label="Needs you" onKeyDown={keys} className="flex w-full flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-3 outline-none focus-visible:ring-2 focus-visible:ring-accent">
      <div className="flex items-center gap-space-2">
        <CircleAlert size={14} className="text-warn" aria-hidden="true" />
        <h2 className="text-ui-strong">
          {shown.length} {shown.length === 1 ? "needs" : "need"} you{savedNow.length > 0 && ` · ${savedNow.length} saved`}
        </h2>
        <p className="ml-auto text-ui-meta text-ink-2" aria-hidden="true">
          ↑↓ move · 1–9 pick · ⌘↵ save · Tab skip · ⌘J here
        </p>
      </div>
      {shown.map((need) => {
        if (need.id !== here?.id) {
          return (
            <p key={need.id} className="flex items-center gap-space-2 text-ui-meta text-ink-2">
              <span className="min-w-0 flex-1 truncate">{need.title}</span>
              {saved[need.id] && <span className="shrink-0">saved: {saved[need.id]!.label}</span>}
            </p>
          );
        }
        return (
          <div key={need.id} className="flex flex-col gap-space-2">
            <p className="text-ui-strong break-words">{need.title}</p>
            <pre className="selectable max-h-[120px] overflow-auto rounded-radius-md border border-line bg-surface p-space-3 font-mono text-ui-small whitespace-pre-wrap">{need.detail}</pre>
            <div className="flex flex-wrap items-center gap-space-2">
              {need.options.map((option, index) => (
                <button key={option.label} type="button" aria-pressed={picked[need.id] === index} onClick={() => setPicked({ ...picked, [need.id]: index })} className={`${small} ${picked[need.id] === index ? "border-accent bg-accent-bg" : ""}`}>
                  <span className="mr-space-1 text-ink-2">{index + 1}</span>
                  {option.label}
                </button>
              ))}
            </div>
            {need.freeText && <input value={text} onChange={(event) => setText(event.target.value)} aria-label="Your answer" maxLength={2000} className="rounded-radius-md border border-line bg-surface px-space-2 py-space-1" />}
            <div className="flex items-center gap-space-2">
              <button type="button" disabled={!choice} onClick={save} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary disabled:opacity-50">
                {others.length === 0 ? (savedNow.length > 0 ? `Send ${savedNow.filter((each) => each.id !== need.id).length + 1}` : "Send") : "Save & next"} <span aria-hidden="true">⌘↵</span>
              </button>
              {shown.length > 1 && (
                <button type="button" onClick={() => move(1)} className={small}>
                  Skip <span aria-hidden="true">Tab</span>
                </button>
              )}
              <button type="button" onClick={dismiss} className={`${small} text-danger`}>
                Dismiss <span aria-hidden="true">⌘⌫</span>
              </button>
            </div>
          </div>
        );
      })}
      {undo && (
        <p role="status" className="flex items-center gap-space-2 text-ui-meta">
          <Undo2 size={12} aria-hidden="true" />
          Hidden “{needs.find((need) => need.id === undo)?.title}”. It still waits.
          <button type="button" onClick={undoDismiss} className="font-semibold">
            Undo <span aria-hidden="true">⌘Z</span>
          </button>
        </p>
      )}
      {gone.length > 0 && (
        <button type="button" onClick={() => setDismissed([])} className="self-start text-ui-meta text-ink-2">
          Reopen {gone.length} hidden
        </button>
      )}
    </section>
  );
}
