import { TriangleAlert } from "@wonderblok/icons/react";
import { useState } from "react";
import { BrandMark, useDismiss } from "./parts.tsx";
import { compactCount, type ContextUse } from "./view.ts";

/** From this share of the window on, the meter warns. */
const nearly = 0.8;

type Props = {
  /** Null where nothing says how full the window is: Tandem's own agent. */
  reading: ContextUse | null;
  model: string;
  /** The model and the agent or vendor, as the composer names them. */
  name: string;
  by: string | undefined;
  scope: "Coordinator" | "This thread";
  /** Which way the detail opens, so that it stays on screen. */
  up?: boolean;
};

function Ring({ share }: { share: number | null }) {
  return (
    <svg viewBox="0 0 16 16" className="size-[14px] shrink-0 -rotate-90" fill="none" strokeWidth="2.5" aria-hidden="true">
      {/* Dashed and darker when nothing is reported: in a narrow window the ring is all there is. */}
      <circle cx="8" cy="8" r="6" className={share === null ? "stroke-ink-2" : "stroke-line"} strokeDasharray={share === null ? "2.4 2.3" : undefined} />
      {share !== null && <circle cx="8" cy="8" r="6" stroke="currentColor" pathLength="100" strokeDasharray={`${share * 100} 100`} />}
    </svg>
  );
}

/** How full the context window of one conversation or thread is. Pointing at it, focus or a click opens the detail. */
export function ContextMeter({ reading, model, name, by, scope, up }: Props) {
  // Pointing and focus show the detail while they last; a click keeps it.
  const [hover, setHover] = useState(false);
  const [kept, setKept] = useState(false);
  const open = hover || kept;
  const close = () => {
    setHover(false);
    setKept(false);
  };
  const box = useDismiss<HTMLSpanElement>(open, close);
  const share = reading && Math.min(reading.used / reading.size, 1);
  const full = share !== null && share >= nearly;
  const counts = reading && `${compactCount(reading.used)} of ${compactCount(reading.size)}`;
  const percent = share === null ? "" : `${Math.round(share * 100)}% used`;
  return (
    <span
      ref={box}
      className="relative shrink-0 @max-[460px]:static"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onBlur={(event) => event.currentTarget.contains(event.relatedTarget) || close()}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        close();
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Context window: ${counts ? `${counts} tokens, ${percent}${full ? ", nearly full" : ""}` : "not reported"}`}
        onClick={() => setKept(!kept)}
        onFocus={() => setHover(true)}
        className={`flex h-[28px] items-center gap-space-2 rounded-radius-md px-space-2 text-ui-small ${full ? "bg-warn-bg text-warn-ink" : `text-ink-2 ${open ? "bg-bg" : ""}`}`}
      >
        <span className={full ? "text-warn" : "text-ink"}>
          <Ring share={share} />
        </span>
        {full && <TriangleAlert size={14} aria-hidden="true" />}
        <span className="whitespace-nowrap @max-[460px]:sr-only">{counts ?? "Not reported"}</span>
      </button>
      {open && (
        <div role="group" aria-label="Context window" className={`absolute right-0 z-20 flex w-[280px] flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-3 text-ui-small shadow-lg ${up ? "bottom-full mb-space-1" : "top-full mt-space-1"}`}>
          <p className="flex items-center justify-between gap-space-2">
            <span className="text-ui-strong">Context window</span>
            {full ? (
              <span className="flex items-center gap-space-1 font-semibold text-warn-ink">
                <TriangleAlert size={14} aria-hidden="true" />
                Nearly full, {percent}
              </span>
            ) : (
              <span className="font-semibold">{percent || "Not reported"}</span>
            )}
          </p>
          {share === null ? (
            <p>Tandem's own agent does not report how much of the context window is used.</p>
          ) : (
            <>
              <span className="h-[4px] overflow-hidden rounded-radius-full bg-line" aria-hidden="true">
                <span className={`block h-full ${full ? "bg-warn" : "bg-ink"}`} style={{ width: `${share * 100}%` }} />
              </span>
              <p>{counts} tokens used</p>
            </>
          )}
          <p className="flex items-center gap-space-1 border-t border-line pt-space-2">
            <BrandMark model={model} />
            {name}
            <span className="text-ink-2">{by}</span>
            <span className="ml-auto pl-space-2 text-ink-2">{scope}</span>
          </p>
        </div>
      )}
    </span>
  );
}
