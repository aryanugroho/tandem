import { useRef, useState } from "react";

type Limits = { key: string; usual: number; min: number; max: number };

/** A width the user can drag, kept under `key`. Until they do it is `usual`, which may change with what is shown. */
export function useWidth({ key, usual, min, max }: Limits) {
  const within = (width: number) => Math.min(max, Math.max(min, Math.round(width)));
  const [chosen, setChosen] = useState(() => {
    const kept = Number(localStorage.getItem(key));
    return kept ? within(kept) : undefined;
  });
  return {
    width: chosen ?? usual,
    min,
    max,
    move: (next: number) => setChosen(within(next)),
    keep: (next: number) => {
      setChosen(within(next));
      localStorage.setItem(key, String(within(next)));
    },
    reset: () => {
      setChosen(undefined);
      localStorage.removeItem(key);
    },
  };
}

type Props = { label: string; /** The edge of its parent it sits on. */ edge: "left" | "right"; size: ReturnType<typeof useWidth> };

/** The handle on an edge of its parent, which has that width: drag it, use the arrow keys, or double-click for the usual width. */
export function WidthHandle({ label, edge, size: { width, min, max, move, keep, reset } }: Props) {
  const from = useRef<{ x: number; width: number; moved: boolean } | null>(null);
  const outwards = edge === "right" ? 1 : -1;
  // In a small window the parent shows narrower than what was kept: moving starts from what shows.
  const shown = (handle: HTMLElement) => handle.parentElement!.offsetWidth || width;
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        from.current = { x: event.clientX, width: shown(event.currentTarget), moved: false };
      }}
      onPointerMove={(event) => {
        if (!from.current) return;
        from.current.moved = true;
        move(from.current.width + outwards * (event.clientX - from.current.x));
      }}
      onLostPointerCapture={() => {
        if (from.current?.moved) keep(width);
        from.current = null;
      }}
      onDoubleClick={reset}
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 16 : event.key === "ArrowLeft" ? -16 : 0;
        if (step) keep(shown(event.currentTarget) + outwards * step);
      }}
      className={`absolute top-0 z-[1] h-full w-[6px] cursor-col-resize hover:bg-accent focus-visible:bg-accent focus-visible:outline-none ${edge === "right" ? "-right-[3px]" : "-left-[3px]"}`}
    />
  );
}
