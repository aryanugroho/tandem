import { ArrowLeft, ArrowRight, ArrowUpRight, ExternalLink, Globe, MessageSquarePlus, MousePointer2, Pencil, RotateCw, Send, Square, Type, Undo2, X } from "@wonderblok/icons/react";
import { type ComponentType, type ReactNode, useEffect, useRef, useState } from "react";
import { type BrowserState, describeMarks, type Mark, parseAddress, type Point, type Tool } from "./browser.ts";

const tools: [Tool, string, ComponentType<{ size?: number; "aria-hidden"?: boolean }>][] = [
  ["select", "Use the page", MousePointer2],
  ["pen", "Pen", Pencil],
  ["rect", "Rectangle", Square],
  ["arrow", "Arrow", ArrowUpRight],
  ["text", "Note", Type],
  ["pin", "Comment", MessageSquarePlus],
];
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const iconButton = "flex size-[28px] shrink-0 items-center justify-center rounded-radius-md disabled:opacity-40";

type Props = {
  state: BrowserState;
  onChange(next: BrowserState): void;
  tabs: ReactNode;
  full: boolean;
  running: boolean;
  onClose(): void;
  /** The page in the user's own browser. */
  onOpen(url: string): void;
  /** Whether it went; the marks stay if it did not. */
  onSend(text: string): Promise<boolean>;
};

function Drawn({ mark }: { mark: Mark }) {
  const [a, b] = [mark.points[0]!, mark.points.at(-1)!];
  const common = { stroke: "currentColor", strokeWidth: 2, fill: "none", vectorEffect: "non-scaling-stroke" } as const;
  if (mark.kind === "rect") return <rect x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} {...common} />;
  if (mark.kind === "arrow") return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} markerEnd="url(#arrow-head)" {...common} />;
  if (mark.kind === "pen") return <polyline points={mark.points.map((point) => `${point.x},${point.y}`).join(" ")} strokeLinejoin="round" strokeLinecap="round" {...common} />;
  return null;
}

/** The right panel's Browser tab: a page on this Mac, with marks and comments to send to the coordinator. */
export function BrowserPanel({ state, onChange, tabs, full, running, onClose, onOpen, onSend }: Props) {
  const { history, index, marks } = state;
  const url = history[index];
  const [typed, setTyped] = useState(url ?? "");
  const [problem, setProblem] = useState("");
  const [tool, setTool] = useState<Tool>("select");
  const [draft, setDraft] = useState<Mark | null>(null);
  const [reloads, setReloads] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => setTyped(url ?? ""), [url]);
  const parsed = url ? parseAddress(url) : null;
  const local = parsed !== null && "local" in parsed && parsed.local;

  const go = (address: string) => {
    const found = parseAddress(address);
    if ("error" in found) return setProblem(found.error);
    if (new URL(found.url).origin === location.origin) return setProblem("That is this app's own address.");
    setProblem("");
    // A new page starts without the old page's marks.
    onChange({ history: [...history.slice(0, index + 1), found.url], index: index + 1, marks: [] });
    if (!found.local) onOpen(found.url);
  };
  const move = (to: number) => onChange({ ...state, index: to, marks: [] });
  const at = (event: { clientX: number; clientY: number }): Point => {
    const box = stage.current!.getBoundingClientRect();
    return { x: clamp((event.clientX - box.left) / (box.width || 1)), y: clamp((event.clientY - box.top) / (box.height || 1)) };
  };
  const finish = () => {
    if (!draft) return;
    // A click that never moved draws nothing.
    if (draft.points.every((point) => point.x === draft.points[0]!.x && point.y === draft.points[0]!.y)) return setDraft(null);
    onChange({ ...state, marks: [...marks, draft] });
    setDraft(null);
  };
  const comments = marks.filter((mark) => mark.comment.trim() !== "").length;
  const change = (at: number, comment: string) => onChange({ ...state, marks: marks.map((mark, each) => (each === at ? { ...mark, comment } : mark)) });

  return (
    <aside aria-label="Browser" className={full ? "flex min-h-0 flex-1 flex-col" : "flex w-[520px] shrink-0 flex-col border-l border-line"}>
      <header className={`flex h-[48px] shrink-0 items-center justify-between px-space-3 ${full ? "sr-only" : ""}`}>
        {tabs}
        {!full && (
          <button type="button" aria-label="Close browser" onClick={onClose} className={iconButton}>
            <X size={16} />
          </button>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-space-2 overflow-y-auto px-space-3 pb-space-3">
        <div className="flex items-center gap-space-1">
          <button type="button" aria-label="Back" disabled={index < 1} onClick={() => move(index - 1)} className={iconButton}>
            <ArrowLeft size={16} aria-hidden={true} />
          </button>
          <button type="button" aria-label="Forward" disabled={index >= history.length - 1} onClick={() => move(index + 1)} className={iconButton}>
            <ArrowRight size={16} aria-hidden={true} />
          </button>
          <button type="button" aria-label="Reload" disabled={!local} onClick={() => setReloads(reloads + 1)} className={iconButton}>
            <RotateCw size={16} aria-hidden={true} />
          </button>
          <form
            className="flex h-[32px] min-w-0 flex-1 items-center gap-space-2 rounded-radius-md bg-bg px-space-2"
            onSubmit={(event) => {
              event.preventDefault();
              go(typed);
            }}
          >
            <Globe size={14} className="shrink-0 text-ink-2" aria-hidden={true} />
            <input aria-label="Address" placeholder="localhost:5173" value={typed} onChange={(event) => setTyped(event.target.value)} className="min-w-0 flex-1 bg-transparent outline-none!" />
          </form>
          <button type="button" aria-label="Open in browser" disabled={!url} onClick={() => onOpen(url!)} className={iconButton}>
            <ExternalLink size={16} aria-hidden={true} />
          </button>
        </div>
        {problem && (
          <p role="alert" className="text-ui-meta text-danger">
            {problem}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-space-1">
          {tools.map(([each, name, Icon]) => (
            <button key={each} type="button" aria-label={name} aria-pressed={tool === each} disabled={!local} onClick={() => setTool(each)} className={`${iconButton} ${tool === each ? "bg-accent-bg text-accent" : "text-ink-2"}`}>
              <Icon size={16} aria-hidden={true} />
            </button>
          ))}
          <button type="button" aria-label="Undo" disabled={marks.length === 0} onClick={() => onChange({ ...state, marks: marks.slice(0, -1) })} className={`${iconButton} text-ink-2`}>
            <Undo2 size={16} aria-hidden={true} />
          </button>
          {/* One group, so a narrow panel moves both to a second line instead of breaking the label. */}
          <div className="ml-auto flex items-center gap-space-2 whitespace-nowrap">
            <span className="text-ui-meta text-ink-2">
              {plural(marks.length, "mark")} · {plural(comments, "comment")}
            </span>
            <button
              type="button"
              disabled={marks.length === 0 || running}
              onClick={() => {
                void onSend(describeMarks(url!, marks)).then((sent) => sent && onChange({ ...latest.current, marks: [] }));
              }}
              className="flex h-[28px] items-center gap-space-1 rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary disabled:opacity-40"
            >
              <Send size={14} aria-hidden={true} />
              Send to coordinator
            </button>
          </div>
        </div>
        {!url && <p className="rounded-radius-ml border border-line bg-surface p-space-4 text-ui-small text-ink-2">Type the address of a page on this Mac, such as localhost:5173. Draw on it or leave comments, then send them to the coordinator.</p>}
        {url && !local && (
          <div className="flex flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-4 text-ui-small">
            <p>This page is not on this Mac, so Tandem does not show it here.</p>
            <button type="button" onClick={() => onOpen(url)} className="h-[28px] self-start rounded-radius-md border border-line px-space-3">
              Open in browser
            </button>
          </div>
        )}
        {local && (
          <div ref={stage} className="relative min-h-[320px] flex-1 overflow-hidden rounded-radius-ml border border-line bg-surface">
            {/* The page runs on its own address, with no way to reach the app. */}
            <iframe key={`${url}-${reloads}`} title="Page" src={url} sandbox="allow-scripts allow-same-origin allow-forms" referrerPolicy="no-referrer" className="size-full border-0" />
            <div
              data-testid="marks"
              onMouseDown={(event) => {
                if (tool === "select") return;
                const start = at(event);
                if (tool === "pin" || tool === "text") onChange({ ...state, marks: [...marks, { kind: tool, points: [start], comment: "" }] });
                else setDraft({ kind: tool, points: [start], comment: "" });
              }}
              onMouseMove={(event) => {
                if (!draft) return;
                const here = at(event);
                setDraft({ ...draft, points: draft.kind === "pen" ? [...draft.points, here] : [draft.points[0]!, here] });
              }}
              onMouseUp={finish}
              onMouseLeave={finish}
              className={`absolute inset-0 text-danger ${tool === "select" ? "pointer-events-none" : "cursor-crosshair"}`}
            >
              <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full">
                <defs>
                  <marker id="arrow-head" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="0.04" markerHeight="0.04" orient="auto">
                    <path d="M0 0 L10 5 L0 10z" fill="currentColor" />
                  </marker>
                </defs>
                {[...marks, ...(draft ? [draft] : [])].map((mark, each) => (
                  <Drawn key={each} mark={mark} />
                ))}
              </svg>
              {marks.map((mark, each) => (
                <span key={each} aria-hidden="true" style={{ left: `${mark.points[0]!.x * 100}%`, top: `${mark.points[0]!.y * 100}%` }} className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-space-1">
                  <span className="flex size-[20px] items-center justify-center rounded-radius-full bg-danger text-ui-label text-on-primary">{each + 1}</span>
                  {mark.kind === "text" && mark.comment && <span className="rounded-radius-sm bg-surface px-space-1 text-ui-small text-ink">{mark.comment}</span>}
                </span>
              ))}
            </div>
          </div>
        )}
        {marks.length > 0 && (
          <ol aria-label="Comments" className="flex flex-col gap-space-2">
            {marks.map((mark, each) => (
              <li key={each} className="flex items-center gap-space-2">
                <span className="flex size-[20px] shrink-0 items-center justify-center rounded-radius-full bg-danger text-ui-label text-on-primary">{each + 1}</span>
                <input
                  aria-label={`Comment on mark ${each + 1}`}
                  placeholder={mark.kind === "text" ? "Type the note" : "Add a comment…"}
                  value={mark.comment}
                  onChange={(event) => change(each, event.target.value)}
                  className="h-[28px] min-w-0 flex-1 rounded-radius-md border border-line bg-surface px-space-2"
                />
              </li>
            ))}
          </ol>
        )}
      </div>
    </aside>
  );
}
