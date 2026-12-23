import { ChevronDown, CircleAlert, CircleCheck, CircleDashed, CirclePause, CircleStop, Folder, Globe, LoaderCircle } from "@wonderblok/icons/react";
import { brandMarks } from "./brand-marks.ts";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { ThreadState } from "./view.ts";

/** The vendor of a "vendor:model" spec, as its mark. Vendors without one show nothing. */
export function BrandMark({ model, size = "size-[12px]" }: { model: string; size?: string }) {
  const mark = brandMarks[model.split(":")[0]!];
  if (!mark) return null;
  return (
    <svg viewBox="0 0 24 24" className={`${size} shrink-0`} aria-hidden="true">
      <path d={mark.path} fill={mark.color} />
    </svg>
  );
}

type ChipProps = {
  label: string;
  /** The choice for no project in particular. */
  none: string;
  value: string | null;
  projects: { id: string; name: string }[];
  onPick(id: string | null): void;
  onAdd?: (() => void) | undefined;
};

/** Which project the box is for, as a chip inside it. The system menu, so it closes like every other one. */
export function ProjectChip({ label, none, value, projects, onPick, onAdd }: ChipProps) {
  const Mark = value === null && !onAdd ? Globe : Folder;
  return (
    <span className="relative flex h-[28px] items-center rounded-radius-md border border-line bg-accent-bg">
      <Mark size={12} className="pointer-events-none absolute left-space-2 text-ink-2" aria-hidden="true" />
      <select
        aria-label={label}
        value={value ?? ""}
        onChange={(event) => (event.target.value === "+" ? onAdd!() : onPick(event.target.value || null))}
        className="h-full max-w-[180px] appearance-none truncate rounded-radius-md bg-transparent pr-[24px] pl-[26px]"
      >
        <option value="">{none}</option>
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name}
          </option>
        ))}
        {onAdd && <option value="+">Add project…</option>}
      </select>
      <ChevronDown size={12} className="pointer-events-none absolute right-space-2 text-ink-2" aria-hidden="true" />
    </span>
  );
}

/** Closes a popup on a press outside it. The ref goes around the popup and its own button, or that button would open it again. */
export function useDismiss<T extends HTMLElement>(open: boolean, close: () => void) {
  const box = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => void (box.current!.contains(event.target as Node) || close());
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open, close]);
  return box;
}

/** The shade behind a form. A press on it closes the form, unless something was typed: a stray click must not throw that away. */
export function Modal({ onClose, onKeyDown, children }: { onClose(): void; onKeyDown?: (event: KeyboardEvent) => void; children: ReactNode }) {
  const typed = useRef(false);
  return (
    <div
      className="fixed inset-0 z-20 flex items-center justify-center bg-shadow"
      onInput={() => (typed.current = true)}
      onPointerDown={(event) => event.target === event.currentTarget && !typed.current && onClose()}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
}

type SegmentedProps<T extends string | number> = {
  label: string;
  value: T;
  /** `note` stands beside the name, more quietly. */
  options: readonly { value: T; label: string; note?: string }[];
  onChange(value: T): void;
  /** How wide each choice is. */
  each?: string;
};

/** Every choice side by side, the one in use filled. Radio buttons underneath, so the arrow keys move between them. */
export function Segmented<T extends string | number>({ label, value, options, onChange, each = "min-w-[96px]" }: SegmentedProps<T>) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className="flex shrink-0 rounded-radius-md border border-line bg-ground p-[2px]">
      {options.map((option) => (
        <label
          key={option.value}
          className={`flex h-[26px] min-w-0 items-center justify-center gap-space-2 rounded-[6px] px-space-3 text-ui-small has-focus-visible:outline-2 has-focus-visible:outline-accent ${each} ${option.value === value ? "bg-pressed font-semibold" : "text-ink-2"}`}
        >
          <input type="radio" name={name} checked={option.value === value} onChange={() => onChange(option.value)} className="sr-only" />
          {option.label}
          {option.note && <span className="truncate font-normal">{option.note}</span>}
        </label>
      ))}
    </div>
  );
}

export function Toggle({ label, on, disabled, onChange }: { label: string; on: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`flex h-[18px] w-[30px] shrink-0 items-center rounded-radius-full px-[2px] disabled:opacity-40 ${on ? "justify-end bg-primary" : "justify-start bg-control-off"}`}
    >
      <span className={`size-[14px] rounded-radius-full ${on ? "bg-on-primary" : "bg-knob"}`} />
    </button>
  );
}

export const modelName = (model: string) => model.slice(model.indexOf(":") + 1);

const vendors: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google" };
export const vendorName = (model: string) => vendors[model.split(":")[0]!];

export function TandemMark({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} className="shrink-0" aria-hidden="true">
      <rect width="16" height="16" rx="3.6" fill="var(--color-mark)" />
      <circle cx="9.8" cy="6.2" r="3" fill="var(--color-on-mark)" opacity="0.55" />
      <circle cx="6.2" cy="9.8" r="3" fill="var(--color-on-mark)" />
    </svg>
  );
}

const states = {
  running: { Icon: LoaderCircle, color: "text-accent animate-[spin_3.2s_linear_infinite]", label: "Running" },
  completed: { Icon: CircleCheck, color: "text-ok", label: "Done" },
  failed: { Icon: CircleAlert, color: "text-danger", label: "Failed" },
  cancelled: { Icon: CircleStop, color: "text-ink-2", label: "Stopped" },
  interrupted: { Icon: CircleStop, color: "text-warn", label: "Interrupted" },
  held: { Icon: CirclePause, color: "text-warn", label: "Held back" },
  moved: { Icon: CircleStop, color: "text-ink-2", label: "Handed on" },
  waiting: { Icon: CircleDashed, color: "text-ink-2", label: "Not started" },
  needsYou: { Icon: CircleAlert, color: "text-warn", label: "Needs you" },
};

export const stateLabel = (state: ThreadState) => states[state].label;

export function StateIcon({ state, size = 14 }: { state: keyof typeof states; size?: number }) {
  const { Icon, color, label } = states[state];
  return <Icon size={size} className={`shrink-0 ${color}`} role="img" aria-label={label} />;
}
