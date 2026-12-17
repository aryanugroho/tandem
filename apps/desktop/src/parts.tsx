import { CircleAlert, CircleCheck, CircleDashed, CircleStop, FileText, Folder, LoaderCircle, Search, SquarePen, Terminal } from "@wonderblok/icons/react";
import { brandMarks } from "./brand-marks.ts";
import type { Step, ThreadState } from "./view.ts";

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

/** One tool call: what it did, to what, how long it took and whether it failed. */
export function StepRow({ step }: { step: Step }) {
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
