import { CircleAlert, CircleCheck, CircleDashed, CircleStop, Copy, FileText, Folder, LoaderCircle, Search, SquarePen, Terminal } from "@wonderblok/icons/react";
import { brandMarks } from "./brand-marks.ts";
import { useState } from "react";
import { commandResult, duration, type Step, type ThreadState } from "./view.ts";

/** The vendor of a "vendor:model" spec, as its mark. Vendors without one show nothing. */
export function BrandMark({ model }: { model: string }) {
  const mark = brandMarks[model.split(":")[0]!];
  if (!mark) return null;
  return (
    <svg viewBox="0 0 24 24" className="size-[12px] shrink-0" aria-hidden="true">
      <path d={mark.path} fill={mark.color} />
    </svg>
  );
}

export const modelName = (model: string) => model.slice(model.indexOf(":") + 1);

const vendors: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google" };
export const vendorName = (model: string) => vendors[model.split(":")[0]!];

const tools = {
  read_file: { Icon: FileText, verb: "Read", field: "path" },
  list_directory: { Icon: Folder, verb: "Listed", field: "path" },
  search_files: { Icon: Search, verb: "Searched", field: "query" },
  run_command: { Icon: Terminal, verb: "Ran", attempt: "Run", field: "argv" },
  write_file: { Icon: SquarePen, verb: "Wrote", attempt: "Write", field: "path" },
  edit_file: { Icon: SquarePen, verb: "Edited", attempt: "Edit", field: "path" },
} as const;

const lastLines = 7;

/** A command and what it printed. Long output shows its end, where the result usually is. */
function CommandBlock({ step }: { step: Step }) {
  const [all, setAll] = useState(false);
  const argv = [((step.call.input ?? {}) as Record<string, unknown>)["argv"] ?? ""].flat().join(" ");
  const { status, lines } = commandResult(step.output ?? "");
  const shown = all ? lines : lines.slice(-lastLines);
  const chip = !step.done ? "running" : status.replace("exit code ", "Exit ");
  return (
    <section aria-label={`Command ${argv}`} className="overflow-hidden rounded-radius-ml border border-line">
      <header className="flex items-center gap-space-2 bg-bg px-space-3 py-space-2">
        <Terminal size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        <code className="truncate font-mono text-ui-code">{argv}</code>
        <span className="ml-auto shrink-0 text-ui-meta text-ink-2">{step.done && duration(step.durationMs)}</span>
        <span className={`shrink-0 rounded-radius-full px-space-2 text-ui-meta ${step.isError ? "bg-danger-bg text-danger" : "text-ink-2"}`}>
          {!step.done && <LoaderCircle size={12} className="mr-space-1 inline animate-[spin_3.2s_linear_infinite] text-accent" aria-hidden="true" />}
          {chip}
        </span>
      </header>
      {shown.length > 0 && (
        <pre className="selectable max-h-[320px] overflow-auto px-space-3 py-space-2 font-mono text-ui-code whitespace-pre-wrap">
          {shown.map((line, index) => (
            <span key={index} className={/^\s*[×✗✖]|\b\w*Error\b/.test(line) ? "text-danger" : ""}>
              {line}
              {"\n"}
            </span>
          ))}
        </pre>
      )}
      {lines.length > 0 && (
        <footer className="flex items-center gap-space-3 bg-bg px-space-3 py-space-1 text-ui-meta text-ink-2">
          <span>{shown.length < lines.length ? `Last ${shown.length} of ${lines.length} lines` : `${lines.length} ${lines.length === 1 ? "line" : "lines"}`}</span>
          {lines.length > lastLines && (
            <button type="button" onClick={() => setAll(!all)} className="ml-auto h-[24px] text-ink">
              {all ? "Show less" : "Show all"}
            </button>
          )}
          <button
            type="button"
            aria-label="Copy output"
            onClick={() => void navigator.clipboard.writeText(lines.join("\n"))}
            className={`flex size-[24px] items-center justify-center ${lines.length > lastLines ? "" : "ml-auto"}`}
          >
            <Copy size={14} />
          </button>
        </footer>
      )}
    </section>
  );
}

/** One tool call: what it did, to what, how long it took and whether it failed. */
export function StepRow({ step }: { step: Step }) {
  return step.call.name === "run_command" ? <CommandBlock step={step} /> : <ToolRow step={step} />;
}

function ToolRow({ step }: { step: Step }) {
  const known = tools[step.call.name as keyof typeof tools] ?? { Icon: FileText, verb: step.call.name, field: "path" };
  const { Icon, field } = known;
  // A change that is still waiting, or was refused, did not happen.
  const verb = "attempt" in known && (!step.done || step.isError) ? known.attempt : known.verb;
  const input = (step.call.input ?? {}) as Record<string, unknown>;
  return (
    <div className={`flex min-w-0 items-center gap-space-2 text-ui-meta ${step.isError ? "text-danger" : "text-ink-2"}`}>
      <Icon size={12} className="shrink-0" aria-hidden="true" />
      <span>{verb}</span>
      <span className="truncate font-mono">{[input[field] ?? ""].flat().join(" ")}</span>
      <span className="shrink-0">· {!step.done ? "running" : `${step.isError ? "failed, " : ""}${step.durationMs} ms`}</span>
    </div>
  );
}

export function TandemMark() {
  return (
    <svg viewBox="0 0 16 16" className="size-[16px] shrink-0" aria-hidden="true">
      <rect width="16" height="16" rx="3.6" fill="var(--color-accent)" />
      <circle cx="9.8" cy="6.2" r="3" fill="var(--color-surface)" opacity="0.55" />
      <circle cx="6.2" cy="9.8" r="3" fill="var(--color-surface)" />
    </svg>
  );
}

const states = {
  running: { Icon: LoaderCircle, color: "text-accent animate-[spin_3.2s_linear_infinite]", label: "Running" },
  completed: { Icon: CircleCheck, color: "text-ok", label: "Done" },
  failed: { Icon: CircleAlert, color: "text-danger", label: "Failed" },
  cancelled: { Icon: CircleStop, color: "text-ink-2", label: "Stopped" },
  interrupted: { Icon: CircleStop, color: "text-warn", label: "Interrupted" },
  waiting: { Icon: CircleDashed, color: "text-ink-2", label: "Not started" },
  needsYou: { Icon: CircleAlert, color: "text-warn", label: "Needs you" },
};

export const stateLabel = (state: ThreadState) => states[state].label;

export function StateIcon({ state, size = 14 }: { state: keyof typeof states; size?: number }) {
  const { Icon, color, label } = states[state];
  return <Icon size={size} className={`shrink-0 ${color}`} role="img" aria-label={label} />;
}
