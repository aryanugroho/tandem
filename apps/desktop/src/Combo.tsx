import { Check, ChevronDown } from "@wonderblok/icons/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ProviderMark } from "./Providers.tsx";

export type ComboOption = { value: string; label: string; note?: string };
/** Choices under one maker, shown with its mark. */
export type ComboGroup = { key: string; label: string; mark?: string; options: ComboOption[] };

type Props = {
  label: string;
  value: string;
  /** Choices on their own, above the groups (for example "None"). */
  first?: ComboOption[];
  groups: ComboGroup[];
  onChange(value: string): void;
  disabled?: boolean;
  /** Offered at the bottom: any name the user types is used as it is. */
  custom?: string;
  className?: string;
};

/** A list of choices grouped by maker, each with its logo, instead of the system menu. A choice that is not listed (yet) still shows as the one in use. */
export function Combo({ label, value, first = [], groups, onChange, disabled, custom, className = "" }: Props) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  const all = [...first.map((option) => ({ option, mark: undefined as string | undefined })), ...groups.flatMap((group) => group.options.map((option) => ({ option, mark: group.mark })))];
  const current = all.find((each) => each.option.value === value);
  const pick = (next: string) => {
    setOpen(false);
    if (next !== value) onChange(next);
  };
  const item = (option: ComboOption, mark?: string): ReactNode => (
    <button
      key={option.value}
      type="button"
      role="option"
      aria-selected={option.value === value}
      onClick={() => pick(option.value)}
      className={`flex w-full items-center gap-space-2 rounded-radius-md px-space-2 py-space-1 text-left ${option.value === value ? "bg-accent-bg" : "hover:bg-bg"}`}
    >
      {mark && <ProviderMark id={mark} />}
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{option.label}</span>
        {option.note && <span className="text-ui-meta text-ink-2">{option.note}</span>}
      </span>
      {option.value === value && <Check size={14} className="ml-auto shrink-0 text-accent" aria-hidden="true" />}
    </button>
  );
  return (
    <div ref={box} className={`relative ${className}`}>
      <button
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => event.key === "Escape" && setOpen(false)}
        className="flex h-[28px] w-full min-w-0 items-center gap-space-2 rounded-radius-md border border-line bg-surface px-space-2 text-left disabled:opacity-40"
      >
        {current?.mark && <ProviderMark id={current.mark} />}
        <span className="truncate">{current?.option.label ?? value}</span>
        <ChevronDown size={12} className="ml-auto shrink-0 text-ink-2" aria-hidden="true" />
      </button>
      {open && (
        <div role="listbox" aria-label={`${label} choices`} className="absolute right-0 z-10 mt-space-1 flex max-h-[320px] w-[300px] flex-col gap-space-1 overflow-y-auto rounded-radius-ml border border-line bg-surface p-space-2 shadow-lg">
          {first.map((option) => item(option))}
          {/* What is in use stays listed while its list cannot be read. */}
          {!current && value && item({ value, label: value })}
          {groups.map((group) => (
            <div key={group.key} role="group" aria-label={group.label} className="flex flex-col">
              <p className="flex items-center gap-space-2 px-space-2 pt-space-1 text-ui-meta text-ink-2">
                {group.mark && <ProviderMark id={group.mark} />}
                {group.label}
              </p>
              {group.options.map((option) => item(option, group.mark))}
            </div>
          ))}
          {custom && (
            <form
              className="flex gap-space-2 border-t border-line pt-space-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (typed.trim()) {
                  pick(typed.trim());
                  setTyped("");
                }
              }}
            >
              <input aria-label={custom} placeholder={custom} value={typed} onChange={(event) => setTyped(event.target.value)} className="min-w-0 flex-1 rounded-radius-md border border-line bg-surface px-space-2" />
              <button type="submit" className="h-[28px] rounded-radius-md border border-line px-space-3">
                Use
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
