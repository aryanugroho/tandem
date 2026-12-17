import { ArrowUp, Check, Cpu, GitBranch, Laptop, Moon, Square } from "@wonderblok/icons/react";
import { useState } from "react";
import { BrandMark, modelName, vendorName } from "./parts.tsx";

type Props = { model: string; running: boolean; onSend(text: string): void; onStop(): void };

function WhereThreadsRun() {
  const [open, setOpen] = useState(false);
  const facts = [
    [GitBranch, "Worktree in ~/Tandem/.worktrees"],
    [Moon, "Pauses when the Mac sleeps"],
  ] as const;
  return (
    <span className="relative" onKeyDown={(event) => event.key === "Escape" && setOpen(false)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-space-1 text-ui-meta text-ink-2">
        <Laptop size={12} aria-hidden="true" />
        This Mac
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Where threads run"
          className="absolute bottom-[32px] left-0 flex w-[440px] flex-col gap-space-3 rounded-radius-ml border border-line bg-surface p-space-3 shadow-lg"
        >
          <p className="text-ui-meta text-ink-2">Where threads run</p>
          <div className="flex flex-col gap-space-2 rounded-radius-md bg-accent-bg p-space-3">
            <p className="flex items-center gap-space-2 text-ui-strong">
              <Laptop size={14} className="text-accent" aria-hidden="true" />
              This Mac
              <Check size={14} className="ml-auto text-accent" aria-hidden="true" />
            </p>
            <p className="text-ui-meta text-ink-2">Uses your worktrees, tools and keys.</p>
            {facts.map(([Icon, fact]) => (
              <p key={fact} className="flex items-center gap-space-2 text-ui-small text-ink-2">
                <Icon size={14} aria-hidden="true" />
                {fact}
              </p>
            ))}
          </div>
          <p className="flex items-center gap-space-2">
            <Cpu size={14} className="text-ink-2" aria-hidden="true" />
            Runtime
            <span className="ml-auto text-ink-2">Native</span>
          </p>
        </div>
      )}
    </span>
  );
}

export function Composer({ model, running, onSend, onStop }: Props) {
  const [text, setText] = useState("");
  const send = () => {
    if (running || text.trim() === "") return;
    onSend(text.trim());
    setText("");
  };
  return (
    <div className="flex w-full flex-col gap-space-2 rounded-radius-ml border border-line bg-surface pt-space-3 pr-space-2 pb-space-2 pl-space-3">
      <textarea
        aria-label="Message"
        placeholder="Ask the coordinator, or start threads"
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          // Enter while an input method is composing belongs to the input method.
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send();
        }}
        className="field-sizing-content max-h-[160px] resize-none bg-transparent select-text outline-none! placeholder:text-ink-2"
      />
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-space-3 px-space-1 text-ui-small">
          <span className="flex items-center gap-space-1">
            <BrandMark model={model} />
            {modelName(model)}
            <span className="text-ui-meta text-ink-2">{vendorName(model)}</span>
          </span>
          <WhereThreadsRun />
        </div>
        <button
          type="button"
          aria-label={running ? "Stop" : "Send"}
          disabled={!running && text.trim() === ""}
          onClick={running ? onStop : send}
          className="flex size-[26px] items-center justify-center rounded-radius-full bg-accent text-surface disabled:opacity-40"
        >
          {running ? <Square size={12} /> : <ArrowUp size={14} />}
        </button>
      </div>
    </div>
  );
}
