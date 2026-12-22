import { CircleAlert, CornerDownRight } from "@wonderblok/icons/react";
import { useState } from "react";
import { type AskItem, clock } from "./view.ts";

type Props = {
  item: AskItem;
  /** The thread that asks. */
  who: string;
  running: boolean;
  /** The user's words, or null to let the coordinator decide. */
  onAnswer(askId: string, text: string | null): void;
};

/** A thread asked the coordinator. A card while only the user can answer, a line otherwise. */
export function Ask({ item, who, running, onAnswer }: Props) {
  const [text, setText] = useState("");
  if (item.escalated && item.answer === null && running) {
    return (
      <section aria-label={`${who} asks you`} className="flex flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-3">
        <div className="flex items-center gap-space-2">
          <CircleAlert size={14} className="text-warn" aria-hidden="true" />
          <h2 className="text-ui-strong">{who} asks you</h2>
          <p className="text-ui-meta text-ink-2">· {clock(item.at)}</p>
        </div>
        {/* The thread's own words, never the coordinator's, so the card cannot pass for the coordinator. */}
        <p className="whitespace-pre-wrap">{item.question}</p>
        <p className="flex items-center gap-space-1 text-ui-meta text-ink-2">
          <CornerDownRight size={12} aria-hidden="true" />A thread asks this and the coordinator could not answer it. Your answer is information for the thread; it grants nothing.
        </p>
        <form
          className="flex flex-wrap items-center gap-space-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim() !== "") onAnswer(item.askId, text.trim());
          }}
        >
          <input value={text} onChange={(event) => setText(event.target.value)} aria-label="Your answer" maxLength={2000} className="min-w-[180px] flex-1 rounded-radius-md border border-line bg-surface px-space-2 py-space-1" />
          <button type="submit" className="h-[26px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
            Answer
          </button>
          <button type="button" onClick={() => onAnswer(item.askId, null)} className="h-[26px] rounded-radius-md border border-line bg-surface px-space-3">
            Let the coordinator decide
          </button>
        </form>
      </section>
    );
  }
  const status = item.answer !== null ? (item.source === "none" ? "not answered" : "answered") : running ? "waiting" : "not answered";
  return (
    <p className="flex items-center gap-space-2 rounded-radius-md border border-line px-space-3 py-space-2 text-ui-meta text-ink-2">
      <CornerDownRight size={12} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">
        {who} asked me: {item.question}
      </span>
      <span className="shrink-0">
        {status} · {clock(item.at)}
      </span>
    </p>
  );
}
