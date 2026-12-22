import type { Answer, Finding } from "@tandem/core";
import { ShieldCheck } from "@wonderblok/icons/react";

const badge = "rounded-radius-full px-space-2 text-ui-small";

type AskProps = { title: string; family: string; approved: boolean | null; live: boolean; onAnswer(answer: Answer): void };

/** Only one model family is connected: the check would share the blind spots of the work, so the user says whether it goes ahead. */
export function VerifierAsk({ title, family, approved, live, onAnswer }: AskProps) {
  const waiting = approved === null && live;
  return (
    <section aria-label={`Verifier: ${title}`} className="flex flex-col gap-space-2 rounded-radius-ml bg-bg p-space-3">
      <div className="flex items-center gap-space-2">
        <ShieldCheck size={14} className="text-accent" aria-hidden="true" />
        <h2 className="text-ui-strong">{waiting ? "Verifier · waiting for you" : "Verifier"}</h2>
        <span className={`${badge} border border-line`}>Same family</span>
      </div>
      <p>
        Only {family} is connected, so the check of “{title}” would run on the same model family as the thread. It may miss the same bugs.
      </p>
      {waiting ? (
        <div className="flex items-center gap-space-2">
          <button type="button" onClick={() => onAnswer("once")} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
            Check on {family} anyway
          </button>
          <button type="button" onClick={() => onAnswer("deny")} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3">
            Wait and connect another provider
          </button>
        </div>
      ) : (
        <p className="text-ui-meta text-ink-2">{approved === null ? "Not answered" : approved ? `Checked on ${family}` : "Waiting for another provider"}</p>
      )}
    </section>
  );
}

type Props = { title: string; agent: string; same: boolean; findings: Finding[] | null; onOpenThread(): void };

/** What the Verifier found. It read the diff and the goal, never the worker's reasoning. */
export function VerifierCard({ title, agent, same, findings, onOpenThread }: Props) {
  return (
    <section aria-label={`Verifier: ${title}`} className="flex flex-col gap-space-2 rounded-radius-ml bg-bg p-space-3">
      <div className="flex items-center gap-space-2">
        <ShieldCheck size={14} className="text-accent" aria-hidden="true" />
        <h2 className="text-ui-strong">Verifier · {agent} · read-only</h2>
        <span className={`${badge} ${same ? "border border-line" : "bg-accent-bg"}`}>{same ? "Same family" : "Different family"}</span>
      </div>
      <p className="text-ui-meta text-ink-2">Checked the diff of “{title}” against the goal. It never saw the executor’s reasoning, so it does not share its blind spots.</p>
      {findings === null ? (
        <p>It gave no verdict, so this change is not checked.</p>
      ) : findings.length === 0 ? (
        <p>No findings.</p>
      ) : (
        <ul className="flex flex-col gap-space-2">
          {findings.map((finding) => (
            <li key={`${finding.title}${finding.where}`} className="rounded-radius-md border border-line bg-surface p-space-2">
              <p className="text-ui-strong">
                {finding.title} {finding.where && <span className="text-ui-meta text-ink-2">· {finding.where}</span>}
              </p>
              {/* Model output, and so shown as text. */}
              <p>{finding.detail}</p>
            </li>
          ))}
        </ul>
      )}
      <div>
        <button type="button" onClick={onOpenThread} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3">
          Open the verifier thread
        </button>
      </div>
    </section>
  );
}
