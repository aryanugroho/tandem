import type { PermissionMode } from "@tandem/core";
import { Check, ChevronDown, Hand, MessageCircle, ShieldOff, Zap } from "@wonderblok/icons/react";
import { useState } from "react";
import { useDismiss } from "./parts.tsx";

/** Named as Claude Code names them. */
export const modes = [
  { value: "manual", label: "Manual", Icon: Hand, about: "Asks before it writes, runs a command or changes something with a tool" },
  { value: "auto", label: "Auto", Icon: Zap, about: "Works on its own in this project, and asks before a risky step" },
  { value: "bypass", label: "Bypass permissions", short: "Bypass", Icon: ShieldOff, about: "Never asks, not even before a risky step" },
] as const;

export type ModeProps = {
  mode: PermissionMode;
  onMode(mode: PermissionMode): void;
  /** What a new chat starts in, or for a thread, what its chat is in. */
  usual: PermissionMode;
  /** A thread follows its chat until it is given a mode of its own. */
  thread?: { own: boolean; onFollow(): void };
  onSettings?(): void;
};

/** ⇧⇥ goes between the two modes that ask. Bypass is turned on from the menu only, where it says what it does. */
export const nextMode = (mode: PermissionMode): PermissionMode => (mode === "manual" ? "auto" : "manual");

const named = (value: PermissionMode) => modes.find((each) => each.value === value)!;

export function ModePicker({ mode, onMode, usual, thread, onSettings }: ModeProps) {
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const close = () => (setOpen(false), setSure(false));
  const box = useDismiss<HTMLSpanElement>(open, close);
  const { Icon, label, ...rest } = named(mode);
  const pick = (next: PermissionMode) => {
    if (next === "bypass" && mode !== "bypass") return setSure(true);
    onMode(next);
    close();
  };
  const item = "flex w-full items-start gap-space-3 rounded-radius-md px-space-3 py-space-2 text-left hover:bg-bg";
  return (
    <span ref={box} className="shrink-0" onKeyDown={(event) => event.key === "Escape" && close()}>
      <button
        type="button"
        aria-label={`Permission mode: ${label}`}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className={`flex h-[28px] items-center gap-space-1 rounded-radius-md px-space-2 text-ui-small ${mode === "bypass" ? "bg-warn-bg text-warn-ink" : open ? "bg-pressed" : "hover:bg-bg"}`}
      >
        <Icon size={14} className={mode === "bypass" ? "" : "text-ink-2"} aria-hidden="true" />
        {"short" in rest ? rest.short : label}
        <ChevronDown size={14} className={mode === "bypass" ? "" : "text-ink-2"} aria-hidden="true" />
      </button>
      {open && (
        <div role="dialog" aria-label="Permission mode" className="absolute bottom-full left-0 z-10 mb-space-2 flex w-[360px] max-w-full flex-col rounded-radius-ml border border-line bg-surface p-space-1 text-ui-body shadow-lg">
          {sure ? (
            <div className="flex flex-col gap-space-3 p-space-3">
              <p className="flex items-center gap-space-2 text-ui-strong">
                <ShieldOff size={16} className="shrink-0 text-warn" aria-hidden="true" />
                Turn on Bypass permissions?
              </p>
              <p>{thread ? "This thread" : "This chat and its threads"} will write, run commands and use the network without asking you. Text from a web page or a file could steer an agent into something you do not want.</p>
              <p className="text-ui-meta text-ink-2">Secret files stay closed, and what you blocked in Settings stays blocked.</p>
              <span className="flex justify-end gap-space-2">
                <button type="button" onClick={() => setSure(false)} className="h-[28px] rounded-radius-md border border-line px-space-3 text-ui-small">
                  Cancel
                </button>
                <button type="button" onClick={() => (onMode("bypass"), close())} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-small font-semibold text-on-primary">
                  Turn on
                </button>
              </span>
            </div>
          ) : (
            <>
              <p className="flex items-center px-space-3 pt-space-2 pb-space-1 text-ui-label text-ink-2">
                Permission mode
                {!thread && <span className="ml-auto font-normal">⇧⇥ to switch</span>}
              </p>
              {thread && (
                <button type="button" aria-pressed={!thread.own} onClick={() => (thread.onFollow(), close())} className={item}>
                  <MessageCircle size={16} className="mt-[2px] shrink-0 text-ink-2" aria-hidden="true" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={thread.own ? "" : "font-semibold"}>Same as the chat</span>
                    <span className="text-ui-meta text-ink-2">Now {named(usual).label}</span>
                  </span>
                  {!thread.own && <Check size={16} className="mt-[2px] shrink-0" aria-hidden="true" />}
                </button>
              )}
              {modes.map((each) => {
                const on = each.value === mode && (!thread || thread.own);
                return (
                  <button key={each.value} type="button" aria-pressed={on} onClick={() => pick(each.value)} className={`${item} ${on ? "bg-pressed" : ""}`}>
                    <each.Icon size={16} className={`mt-[2px] shrink-0 ${each.value === "bypass" ? "text-warn" : "text-ink-2"}`} aria-hidden="true" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={on ? "font-semibold" : ""}>{each.label}</span>
                      <span className={`text-ui-meta ${on ? "" : "text-ink-2"}`}>{each.about}</span>
                    </span>
                    {on && <Check size={16} className="mt-[2px] shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
              <p className="mt-space-1 flex items-center gap-space-2 border-t border-line px-space-3 py-space-2 text-ui-meta text-ink-2">
                <span className="min-w-0 flex-1">{thread ? "Only this thread changes." : `This chat and its threads. New chats start in ${named(usual).label}.`}</span>
                {onSettings && (
                  <button type="button" onClick={onSettings} className="shrink-0 text-ink">
                    Settings
                  </button>
                )}
              </p>
            </>
          )}
        </div>
      )}
    </span>
  );
}
