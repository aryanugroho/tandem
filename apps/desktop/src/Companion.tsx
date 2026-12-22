import { useState } from "react";
import type { HatName } from "@tandem/core";
import { cast } from "./companion-art.ts";
import { hats } from "./crew-art.ts";
import { TandemMark, Toggle } from "./parts.tsx";
import { type CompanionId, saveCompanion, useCompanion } from "./prefs.ts";

export type Mood = keyof (typeof cast)["duo"]["moods"];

type FaceProps = { id: CompanionId; mood?: Mood; size: number; motion?: "hi" | "pop" | "peek" | undefined; /** The accessory of the job it is on, for the companions that have a crew. */ hat?: HatName | undefined };

/** The accessory of a job, if the companion has a crew. */
function worn(id: string, hat: HatName): string {
  const crew: Record<string, string> = (hats as Record<string, Record<string, string>>)[id] ?? {};
  return Object.hasOwn(crew, hat) ? crew[hat]! : "";
}

/** One character as drawn on the canvas. The markup is ours and built in, never from outside. */
export function Face({ id, mood = "idle", size, motion, hat }: FaceProps) {
  const member = cast[id];
  return (
    <svg
      viewBox="0 0 56 56"
      width={size}
      height={size}
      aria-hidden="true"
      data-companion={`${id} ${mood}`}
      className={`companion shrink-0 ${motion ? `companion-${motion}` : ""}`}
      dangerouslySetInnerHTML={{ __html: member.body + member.moods[mood] + (hat ? worn(id, hat) : "") }}
    />
  );
}

/** The chosen companion, or the plain Tandem mark in quiet mode. */
export function Companion({ mark, ...face }: Omit<FaceProps, "id"> & { mark?: boolean }) {
  const { id, quiet } = useCompanion();
  // Quiet: the mark only where the mark stood before there was a companion.
  if (quiet) return mark ? <TandemMark /> : null;
  return <Face id={id} {...face} />;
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
            <Face id={chosen.id} size={80} />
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
