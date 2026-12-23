import { Ban, ChevronDown, ChevronRight, Copy, FileText, Folder, Globe, Plug, Search, ShieldCheck, SquarePen, Terminal, Wrench } from "@wonderblok/icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { Answered } from "./Approval.tsx";
import { brandMarks } from "./brand-marks.ts";
import { BrandMark, StateIcon } from "./parts.tsx";
import { type ApprovalItem, commandResult, duration, mcpCall, type Step } from "./view.ts";

type Icon = typeof FileText;
type Did = { Icon: Icon; verb: string; /** What it is called until it has worked. */ attempt?: string };

/** What a step does, for Tandem's own tools by name and for an outside agent's by what it says it is. */
const does: Record<string, Did> = {
  read: { Icon: FileText, verb: "Read" },
  list: { Icon: Folder, verb: "Listed" },
  search: { Icon: Search, verb: "Searched" },
  fetch: { Icon: Globe, verb: "Fetched", attempt: "Fetch" },
  execute: { Icon: Terminal, verb: "Ran", attempt: "Run" },
  write: { Icon: SquarePen, verb: "Wrote", attempt: "Write" },
  edit: { Icon: SquarePen, verb: "Edited", attempt: "Edit" },
};
const own: Record<string, string> = { read_file: "read", list_directory: "list", search_files: "search", run_command: "execute", write_file: "write", edit_file: "edit" };

const spelled: Record<string, string> = { github: "GitHub", posthog: "PostHog", paypal: "PayPal", openai: "OpenAI", producthunt: "Product Hunt", googledrive: "Google Drive", googlecalendar: "Google Calendar", drawio: "draw.io", mcp: "MCP" };
const wordsIn = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean).map((word) => word.toLowerCase());
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "acme-workbench" as people write it. */
const serverName = (server: string) => wordsIn(server).map((word) => spelled[word] ?? capital(word)).join(" ") || server;
/** "search_issues" and "searchIssues" as words. */
const toolName = (tool: string) => capital(wordsIn(tool).join(" ")) || tool;

/** The mark of the service a server is for, when its name says so. */
function brandOf(server: string): string | undefined {
  const words = wordsIn(server);
  // "google" alone is the mark of its models, not of a service.
  return [words.join(""), ...words].find((word) => word !== "google" && Object.hasOwn(brandMarks, word));
}

const inputOf = (step: Step) => Object.entries((step.call.input ?? {}) as Record<string, unknown>);
const baseName = (path: string) => path.replace(/\/+$/, "").split("/").at(-1)!;
/** The first plain values of an input, which say best what a call was about. */
const values = (step: Step, most: number) =>
  inputOf(step)
    .flatMap(([, value]) => (typeof value === "number" || (typeof value === "string" && value.trim()) ? [String(value).replace(/\s+/g, " ").trim().slice(0, 80)] : []))
    .slice(0, most)
    .join(", ");

type About = { key: string; brand?: string | undefined; Icon: Icon; who?: string; act: string; arg: string; command: boolean };

/** How one step reads: "Linear · Search issues · restore", "Edited · restore.ts". */
function aboutOf(step: Step, most = 2): About {
  const { name, input } = step.call;
  const mcp = mcpCall(name);
  if (mcp) return { key: name, brand: brandOf(mcp.server), Icon: Plug, who: serverName(mcp.server), act: toolName(mcp.tool), arg: values(step, most), command: false };
  const kind = own[name] ?? step.kind ?? "";
  const known = Object.hasOwn(does, kind) ? does[kind]! : undefined;
  if (!known) return { key: name, Icon: Wrench, act: /^[\w-]+$/.test(name) ? toolName(name) : name, arg: values(step, most), command: false };
  const { path, argv, command, query } = (input ?? {}) as Record<string, unknown>;
  // An outside agent says what it does in its title: "Read src/a.ts", "`pnpm test`".
  const title = own[name] ? "" : name.replace(/^(read|edit|write|fetch|search|run) (?=\S)/i, "").replace(/^`([\s\S]*)`$/, "$1");
  const files = step.files?.length ? step.files.map((file) => file.path) : typeof path === "string" && path ? [path] : [];
  const arg =
    kind === "execute"
      ? argv ? [argv].flat().join(" ") : typeof command === "string" ? command : title
      : kind === "search"
        ? typeof query === "string" ? query : title
        : (kind === "read" || kind === "edit" || kind === "write") && files.length ? listed(files.map(baseName)) : files[0] ?? title;
  // A change that is still waiting, or was refused, did not happen.
  const act = known.attempt && (!step.done || step.isError) ? known.attempt : known.verb;
  return { key: kind, Icon: known.Icon, act, arg, command: kind === "execute" };
}

const listed = (names: string[]) => {
  const each = [...new Set(names)];
  return each.length > 3 ? `${each.slice(0, 2).join(", ")} and ${each.length - 2} more` : each.join(", ");
};

/** Seconds with one decimal while they are few, as a short call is told by it. */
const took = (milliseconds: number) => (milliseconds < 9_950 ? `${Math.max(0.1, milliseconds / 1000).toFixed(1)}s` : duration(milliseconds));

const waits = (step: Step) => !step.done && step.approvals.some((approval) => approval.answer === null);
const denied = (step: Step) => step.isError && step.approvals.at(-1)?.answer === "deny";

export type Note = { kind: "note"; key: number; text: string };
/** A line of its own between the steps, drawn by the conversation. */
export type Line = { kind: "line"; key: number; body: ReactNode };
export type Row = Note | Line | { kind: "calls"; key: string; steps: Step[] };

/** Steps in the order they came, where the same tool used again and again is one row. */
export function rowsOf(entries: (Step | Note | Line)[]): Row[] {
  const rows: Row[] = [];
  for (const entry of entries) {
    if (!("call" in entry)) {
      rows.push(entry);
      continue;
    }
    const step = entry;
    const last = rows.at(-1);
    const before = last?.kind === "calls" ? last.steps.at(-1)! : undefined;
    const { key, command } = aboutOf(step);
    // Only what went well is folded together: a failure or a question has a row of its own, and so has every command.
    const plain = (each: Step) => each.done && !each.isError;
    if (before && last?.kind === "calls" && !command && plain(step) && plain(before) && aboutOf(before).key === key) last.steps.push(step);
    else rows.push({ kind: "calls", key: step.call.id, steps: [step] });
  }
  return rows;
}

type Asks = {
  /** The turn still runs, so a step without an end is still at it. */
  live: boolean;
  /** Draws what the user was asked about a step, and the answer. Without it only the answer shows. */
  ask?: ((approval: ApprovalItem) => ReactNode) | undefined;
};

function Mark({ about, size }: { about: About; size: number }) {
  return about.brand ? <BrandMark model={about.brand} size={size === 14 ? "size-[14px]" : "size-[16px]"} /> : <about.Icon size={size} className="shrink-0 text-ink-2" aria-hidden="true" />;
}

/** One entry of the list: its mark, and the line that leads to the next one. */
function Entry({ mark, last, children }: { mark: ReactNode; last: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-space-3">
      <span className="flex w-[24px] shrink-0 flex-col items-center">
        <span className="flex h-[32px] items-center">{mark}</span>
        {!last && <span className="w-px flex-1 bg-line" />}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

export function WorkRows({ rows, ...asks }: { rows: Row[] } & Asks) {
  return (
    <ol className="flex flex-col text-ui-body">
      {rows.map((row, index) => {
        const last = index === rows.length - 1;
        if (row.kind === "calls") {
          return (
            <Entry key={`${row.kind}-${row.key}`} mark={<Mark about={aboutOf(row.steps[0]!)} size={16} />} last={last}>
              {row.steps.length === 1 ? <Call step={row.steps[0]!} {...asks} /> : <Calls steps={row.steps} {...asks} />}
            </Entry>
          );
        }
        return (
          <Entry key={`${row.kind}-${row.key}`} mark={<span className="size-[6px] rounded-radius-full bg-ink-2" />} last={last}>
            {row.kind === "note" ? <p className="py-[6px] break-words whitespace-pre-wrap text-ink-2">{row.text}</p> : row.body}
          </Entry>
        );
      })}
    </ol>
  );
}

type HeadProps = { about?: About; arg: string; time?: ReactNode; state?: ReactNode; open: boolean; onOpen: (() => void) | undefined };

function Head({ about, arg, time, state, open, onOpen }: HeadProps) {
  const Chevron = open ? ChevronDown : ChevronRight;
  const line = (
    <>
      {about?.who && <span className="shrink-0 text-ui-strong">{about.who}</span>}
      {about && <span className={about.arg ? "shrink-0" : "truncate"}>{about.act}</span>}
      <span title={arg} className="min-w-0 flex-1 truncate text-ui-small text-ink-2">
        {arg}
      </span>
      {time && <span className="shrink-0 text-ui-meta text-ink-2">{time}</span>}
      {state}
      {onOpen && <Chevron size={14} className="shrink-0 text-ink-2" aria-hidden="true" />}
    </>
  );
  const look = "flex min-h-[32px] w-full min-w-0 items-center gap-space-2 text-left";
  return onOpen ? (
    <button type="button" aria-expanded={open} onClick={onOpen} className={look}>
      {line}
    </button>
  ) : (
    <div className={look}>{line}</div>
  );
}

/** How long something has been going on, counted while it is looked at. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  return duration(Math.max(0, now - since));
}

/** The same tool used several times in a row. */
function Calls({ steps, ...asks }: { steps: Step[] } & Asks) {
  const [open, setOpen] = useState(false);
  const about = aboutOf(steps[0]!);
  const args = steps.map((step) => aboutOf(step, 1).arg).filter(Boolean);
  const sum = steps.reduce((total, step) => total + step.durationMs, 0);
  return (
    <section aria-label={[about.who, about.act, `${steps.length} calls`].filter(Boolean).join(" ")}>
      <Head about={about} arg={listed(args)} time={`${steps.length} calls · ${took(sum)}`} open={open} onOpen={() => setOpen(!open)} />
      {open && steps.map((step) => <Call key={step.call.id} step={step} inside {...asks} />)}
    </section>
  );
}

/** One call: what it did and to what, how long it took and how it ended, and on request what was sent and what came back. */
export function Call({ step, inside, live, ask }: { step: Step; inside?: boolean } & Asks) {
  const [picked, setPicked] = useState<boolean>();
  const about = aboutOf(step);
  const waiting = live && waits(step);
  const refused = denied(step);
  const has = inputOf(step).length > 0 || Boolean(step.output) || step.approvals.length > 0 || Boolean(step.files?.length);
  // What needs a look is open by itself.
  const open = has && (picked ?? (waiting || (step.isError && !refused)));
  const state = waiting ? (
    <StateIcon state="needsYou" size={16} />
  ) : !step.done ? (
    <StateIcon state={live ? "running" : "interrupted"} size={16} />
  ) : refused ? (
    <Ban size={16} className="shrink-0 text-ink-2" aria-hidden="true" />
  ) : step.isError ? (
    <StateIcon state="failed" size={16} />
  ) : undefined;
  const time = refused ? "Denied" : step.done ? took(step.durationMs) : live && !waiting ? <Elapsed since={step.at} /> : undefined;
  return (
    <section aria-label={about.command ? `Command ${about.arg}` : [about.who, about.act, about.arg].filter(Boolean).join(" ")}>
      <Head {...(inside ? {} : { about })} arg={inside ? about.arg || about.act : about.arg} time={time} state={state} open={open} onOpen={has ? () => setPicked(!open) : undefined} />
      {open && <Detail step={step} command={about.command} waiting={waiting} ask={ask} />}
    </section>
  );
}

const lastLines = 7;
const shownValue = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value)) ?? "";
/** A result that is JSON reads better with its lines broken. */
const readable = (text: string) => {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
};

function Detail({ step, command, waiting, ask }: { step: Step; command: boolean; waiting: boolean; ask: Asks["ask"] }) {
  const [all, setAll] = useState(false);
  // Tandem's own command says how it ended on its first line. Other results are the wrapped words alone.
  const { status, lines } = commandResult(step.call.name === "run_command" ? (step.output ?? "") : `\n${step.output ?? ""}`);
  const text = command ? lines.join("\n") : readable(lines.join("\n"));
  const printed = text ? text.split("\n") : [];
  const shown = all || !command ? printed : printed.slice(-lastLines);
  const sent = command ? [] : inputOf(step);
  const files = sent.length ? [] : (step.files ?? []);
  const settled = waiting ? step.approvals.filter((approval) => approval.answer) : step.approvals;
  return (
    <div className="selectable flex flex-col gap-space-2 pt-space-1 pb-space-3">
      {waiting && !ask && <p className="text-ui-small text-warn-ink">Waiting for your answer in the chat.</p>}
      {sent.length > 0 && !waiting && (
        <>
          <p className="text-ui-label text-ink-2">Sent</p>
          <dl className="grid max-h-[240px] grid-cols-[fit-content(160px)_1fr] gap-x-space-4 overflow-auto font-mono text-ui-code">
            {sent.map(([key, value]) => (
              <div key={key} className="contents">
                <dt className="min-w-[64px] break-words text-ink-2">{key}</dt>
                <dd className="min-w-0 break-words whitespace-pre-wrap">{shownValue(value)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {files.map((file) => (
        <p key={file.path} className="font-mono text-ui-code break-all">
          {file.path}
        </p>
      ))}
      {shown.length > 0 && (
        <>
          {!command && !step.isError && <p className="text-ui-label text-ink-2">Got back</p>}
          <pre className={`max-h-[320px] overflow-auto font-mono text-ui-code break-words whitespace-pre-wrap ${step.isError && !command ? "text-danger" : ""}`}>
            {shown.map((line, index) => (
              <span key={index} className={command && /^\s*[×✗✖]|\b\w*Error\b/.test(line) ? "text-danger" : ""}>
                {line}
                {"\n"}
              </span>
            ))}
          </pre>
        </>
      )}
      {waiting && ask && step.approvals.filter((approval) => !approval.answer).map((approval) => <div key={approval.approvalId}>{ask(approval)}</div>)}
      {(printed.length > 0 || status || settled.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-space-3 text-ui-meta text-ink-2">
          {settled.map((approval) => (ask ? <div key={approval.approvalId}>{ask(approval)}</div> : <Answered key={approval.approvalId} approval={approval} />))}
          {status && <span className={step.isError ? "text-danger" : ""}>{status.replace("exit code ", "Exit ")}</span>}
          {command && printed.length > 0 && <span>{shown.length < printed.length ? `Last ${shown.length} of ${printed.length} lines` : `${printed.length} ${printed.length === 1 ? "line" : "lines"}`}</span>}
          {command && printed.length > lastLines && (
            <button type="button" onClick={() => setAll(!all)} className="h-[24px] text-ink">
              {all ? "Show less" : "Show all"}
            </button>
          )}
          {printed.length > 0 && (
            <button type="button" aria-label="Copy output" onClick={() => void navigator.clipboard.writeText(text)} className="ml-auto flex h-[24px] items-center gap-space-1 text-ui-small text-ink">
              <Copy size={14} aria-hidden="true" />
              Copy
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** How long a turn's work took, in words. */
function inWords(milliseconds: number): string {
  const seconds = Math.max(1, Math.round(milliseconds / 1000));
  const [count, unit] = seconds < 60 ? [seconds, "second"] : seconds < 3600 ? [Math.round(seconds / 60), "minute"] : [Math.round(seconds / 3600), "hour"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** All the work that led to an answer, as one line that opens: who was used, how long it took and in how many steps. */
export function Work({ rows, took: time, live, ask }: { rows: Row[]; took: number } & Asks) {
  const [picked, setPicked] = useState<boolean>();
  // What is going on now is worth seeing; what is over is there for who asks.
  const open = picked ?? live;
  const calls = rows.flatMap((row) => (row.kind === "calls" ? [aboutOf(row.steps[0]!)] : []));
  // Services first, as their marks say the most, then what changed something.
  const weight = (about: About) => (about.who ? 0 : about.command ? 1 : about.Icon === SquarePen ? 2 : 3);
  const marks = [...new Map(calls.map((about) => [about.brand ?? about.who ?? about.Icon, about])).values()].sort((a, b) => weight(a) - weight(b)).slice(0, 4);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section aria-label="Work" className="flex flex-col text-ui-body">
      <button type="button" aria-expanded={open} onClick={() => setPicked(!open)} className="flex min-h-[32px] items-center gap-space-2 self-start text-left">
        <span className="flex" aria-hidden="true">
          {(marks.length ? marks : [undefined]).map((about, index) => (
            <span key={index} className={`flex size-[24px] items-center justify-center rounded-radius-full border border-line bg-surface ${index ? "-ml-[4px]" : ""}`}>
              {about ? <Mark about={about} size={14} /> : <ShieldCheck size={14} className="text-ink-2" />}
            </span>
          ))}
        </span>
        <span>{calls.length === 0 ? `${rows.length} permissions answered` : live ? "Working" : `Worked for ${inWords(time)}`}</span>
        {calls.length > 0 && <span className="text-ui-meta text-ink-2">{`${calls.length} ${calls.length === 1 ? "step" : "steps"}`}</span>}
        <Chevron size={14} className="text-ink-2" aria-hidden="true" />
      </button>
      {open && <WorkRows rows={rows} live={live} ask={ask} />}
    </section>
  );
}
