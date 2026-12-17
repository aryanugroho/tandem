import { ArrowUp, Laptop, Square } from "@wonderblok/icons/react";
import { useState } from "react";
import { BrandMark, modelName, vendorName } from "./parts.tsx";

type Props = { model: string; running: boolean; onSend(text: string): void; onStop(): void };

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
          <span className="flex items-center gap-space-1 text-ui-meta text-ink-2">
            <Laptop size={12} aria-hidden="true" />
            This Mac
          </span>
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
