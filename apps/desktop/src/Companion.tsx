import { useEffect, useRef, useState } from "react";
import type { HatName } from "@tandem/core";
import { cast } from "./companion-art.ts";
import { hats } from "./crew-art.ts";
import { TandemMark, Toggle } from "./parts.tsx";
import { type CompanionId, saveCompanion, useCompanion } from "./prefs.ts";

export type Mood = keyof (typeof cast)["duo"]["moods"];

type FaceProps = { id: CompanionId; mood?: Mood; size: number; motion?: "hi" | "pop" | "peek" | undefined; /** The accessory of the job it is on, for the companions that have a crew. */ hat?: HatName | undefined; /** Draws what it needs to turn shy and to laugh. */ reacts?: boolean };

/** The face, and over it what only shows near the pointer or on a click: cheeks, then its happy eyes with an open mouth. */
function reacting(id: CompanionId, mood: Mood, hat: string): string {
  const { body, moods } = cast[id];
  // The cheeks and the mouth sit where this character's eyes are.
  const [[x1, y, r], [x2]] = [...moods.idle.matchAll(/<ellipse class="eye" cx="([\d.]+)" cy="([\d.]+)" rx="([\d.]+)"/g)].map((eye) => eye.slice(1).map(Number)) as [[number, number, number], [number]];
  const cheek = (x: number) => `<ellipse cx="${x}" cy="${y + r * 1.9}" rx="${r * 1.25}" ry="${r * 0.72}" fill="var(--color-pp-rose-2)"/>`;
  const mid = (x1 + x2) / 2;
  const half = r * 1.2;
  const top = y + r * 1.6;
  const mouth = `<path d="M${mid - half} ${top}Q${mid} ${top + half * 2.2} ${mid + half} ${top}Z" fill="var(--color-art-ink)"/>`;
  return `<g class="companion-all">${body}<g class="companion-blush">${cheek(x1 - r * 1.5)}${cheek(x2 + r * 1.5)}</g><g class="companion-calm">${moods[mood]}</g><g class="companion-laugh">${moods.ok}${mouth}</g>${hat}</g>`;
}

/** The accessory of a job, if the companion has a crew. */
function worn(id: string, hat: HatName): string {
  const crew: Record<string, string> = (hats as Record<string, Record<string, string>>)[id] ?? {};
  return Object.hasOwn(crew, hat) ? crew[hat]! : "";
}

/** One character as drawn on the canvas. The markup is ours and built in, never from outside. */
export function Face({ id, mood = "idle", size, motion, hat, reacts }: FaceProps) {
  const member = cast[id];
  const added = hat ? worn(id, hat) : "";
  return (
    <svg
      viewBox="0 0 56 56"
      width={size}
      height={size}
      aria-hidden="true"
      data-companion={`${id} ${mood}`}
      className={`companion shrink-0 ${motion ? `companion-${motion}` : ""}`}
      dangerouslySetInnerHTML={{ __html: reacts ? reacting(id, mood, added) : member.body + member.moods[mood] + added }}
    />
  );
}

/** A face that turns shy as the pointer comes near, and laughs when clicked (storyboard frame qTT4js). */
export function Playful(face: Omit<FaceProps, "reacts">) {
  const { name } = useCompanion();
  const button = useRef<HTMLButtonElement>(null);
  const [laugh, setLaugh] = useState(0);
  useEffect(() => {
    const at = button.current!;
    // The nearer the pointer, the more it looks away, leans away and blushes.
    const shy = (x: number, y: number) => {
      const box = at.getBoundingClientRect();
      const dx = x - (box.left + box.width / 2);
      const dy = y - (box.top + box.height / 2);
      const far = Math.hypot(dx, dy) || 1;
      const near = Math.max(0, Math.min(1, (box.width * 1.6 - far) / (box.width * 1.1)));
      const set = (property: string, value: string) => at.style.setProperty(property, value);
      set("--ex", `${(-dx / far) * 2.4 * near}px`);
      set("--ey", `${(1.2 - dy / far) * near}px`);
      set("--lx", `${(-dx / far) * 4 * near}px`);
      set("--ly", `${2 * near}px`);
      set("--lr", `${(-dx / far) * 8 * near}deg`);
      set("--ls", `${1 - 0.07 * near}`);
      set("--blush", `${0.85 * near}`);
    };
    const move = (event: PointerEvent) => shy(event.clientX, event.clientY);
    const gone = () => shy(-10_000, -10_000);
    window.addEventListener("pointermove", move);
    document.addEventListener("pointerleave", gone);
    return () => {
      window.removeEventListener("pointermove", move);
      document.removeEventListener("pointerleave", gone);
    };
  }, []);
  const peeking = face.motion === "peek";
  useEffect(() => {
    if (!peeking) return;
    // Peeking, it floats over the page, so clicks go through it: one that lands on no control tickles it.
    const tap = (event: MouseEvent) => {
      const box = button.current!.getBoundingClientRect();
      const on = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      if (on && !(event.target as Element).closest("button, a, input, select, textarea, summary")) setLaugh((count) => count + 1);
    };
    window.addEventListener("click", tap);
    return () => window.removeEventListener("click", tap);
  }, [peeking]);
  useEffect(() => {
    if (!laugh) return;
    const at = button.current!;
    void at.offsetWidth; // the class was just taken off, so a second click starts the wiggle over
    at.classList.add("tickled");
    const done = setTimeout(() => setLaugh(0), 900);
    return () => {
      clearTimeout(done);
      at.classList.remove("tickled");
    };
  }, [laugh]);
  return (
    // Peeking, only the head shows. It inherits no pointer events from where it floats.
    <button ref={button} type="button" aria-label={`Tickle ${name}`} onClick={() => setLaugh(laugh + 1)} className={`relative flex w-fit items-start rounded-radius-ml ${peeking ? "h-[34px]" : ""}`}>
      <Face {...face} reacts />
      {laugh > 0 && (
        <span key={laugh} aria-hidden="true" className="companion-hehe">
          hehe
        </span>
      )}
    </button>
  );
}

/** The chosen companion, or the plain Tandem mark in quiet mode. */
export function Companion({ mark, playful, ...face }: Omit<FaceProps, "id" | "reacts"> & { mark?: boolean; playful?: boolean }) {
  const { id, quiet } = useCompanion();
  // Quiet: the mark only where the mark stood before there was a companion.
  if (quiet) return mark ? <TandemMark /> : null;
  return playful ? <Playful id={id} {...face} /> : <Face id={id} {...face} />;
}

export function CastGrid({ picked, onPick }: { picked: CompanionId; onPick(id: CompanionId): void }) {
  return (
    <div role="group" aria-label="Companions" className="grid grid-cols-5 gap-space-2">
      {(Object.keys(cast) as CompanionId[]).map((id) => (
        <button key={id} type="button" aria-pressed={picked === id} onClick={() => onPick(id)} className="flex flex-col items-center gap-space-1">
          <span className={`flex h-[64px] w-full items-center justify-center rounded-radius-ml border ${picked === id ? "border-accent" : "border-transparent"}`} style={{ backgroundColor: cast[id].bg }}>
            <Face id={id} size={48} />
          </span>
          <span className={picked === id ? "font-semibold" : "text-ink-2"}>{cast[id].name}</span>
        </button>
      ))}
    </div>
  );
}

const moods: [Mood, string][] = [
  ["idle", "Resting with you"],
  ["ask", "Needs you"],
  ["ok", "Done"],
  ["sleep", "Quiet hours"],
];
const card = "rounded-radius-ml border border-line bg-surface";

export function CompanionSettings() {
  const chosen = useCompanion();
  const member = cast[chosen.id];
  const [typed, setTyped] = useState<string>();
  const rename = () => {
    saveCompanion({ name: (typed ?? chosen.name).trim() || member.name });
    setTyped(undefined);
  };
  return (
    <>
      <h3 className="text-ui-label text-ink-2">Your companion</h3>
      <section aria-label="Your companion" className={`${card} flex flex-col`}>
        <div className="flex flex-wrap items-center gap-space-4 p-space-4">
          <span className="flex size-[96px] items-center justify-center rounded-radius-ml" style={{ backgroundColor: member.bg }}>
            <Playful id={chosen.id} size={80} />
          </span>
          <div className="flex min-w-0 flex-1 basis-[280px] flex-col gap-space-2">
            <p className="text-ui-heading">{chosen.name}</p>
            <p className="text-ui-small text-ink-2">
              {member.role} · {member.about}
            </p>
            <form
              className="flex gap-space-2"
              onSubmit={(event) => {
                event.preventDefault();
                rename();
              }}
            >
              <input aria-label="Name" maxLength={24} value={typed ?? chosen.name} onChange={(event) => setTyped(event.target.value)} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-2" />
              <button type="submit" className="h-[28px] rounded-radius-md border border-line px-space-3">
                Rename
              </button>
            </form>
          </div>
        </div>
        <ul className="flex flex-wrap gap-space-5 border-t border-line p-space-3">
          {moods.map(([mood, label]) => (
            <li key={mood} className="flex flex-col items-center gap-space-1 text-ui-small text-ink-2">
              <Face id={chosen.id} mood={mood} size={40} />
              {label}
            </li>
          ))}
        </ul>
      </section>
      <h3 className="text-ui-label text-ink-2">Change companion</h3>
      <section aria-label="Change companion" className={`${card} p-space-4`}>
        <CastGrid
          picked={chosen.id}
          onPick={(id) => {
            setTyped(undefined);
            saveCompanion({ id });
          }}
        />
      </section>
      <h3 className="text-ui-label text-ink-2">Where it shows up</h3>
      <section aria-label="Where it shows up" className={`${card} px-space-4`}>
        <div className="flex min-h-[48px] items-center gap-space-3">
          <span className="flex-1">Peeks over the composer while a reply is on its way</span>
          <Toggle label="Peeks over the composer" on={chosen.peeks} onChange={(peeks) => saveCompanion({ peeks })} />
        </div>
        <div className="flex min-h-[48px] items-center gap-space-3 border-t border-line">
          <span className="flex flex-1 flex-col">
            <span>Quiet mode</span>
            <span className="text-ui-small text-ink-2">The plain Tandem mark, no companion</span>
          </span>
          <Toggle label="Quiet mode" on={chosen.quiet} onChange={(quiet) => saveCompanion({ quiet })} />
        </div>
      </section>
      <p className="text-ui-small text-ink-2">Never in diff review, terminal output, tool details or approvals. Motion follows Reduce motion in macOS.</p>
    </>
  );
}
