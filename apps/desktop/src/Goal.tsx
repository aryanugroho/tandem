import { type GoalState, goalMet, showCheck } from "@tandem/core";
import { CircleAlert, CircleCheck, Target } from "@wonderblok/icons/react";

/** How far a goal is, in a few words. */
export function goalProgress(goal: GoalState) {
  if (goalMet(goal)) return "met";
  if (goal.accepted) return "accepted as unmet";
  if (goal.results === null) return "not checked yet";
  return `${goal.results.filter((result) => result.passed).length} of ${goal.checks.length} checks`;
}

type StripProps = { goal: GoalState; busy: boolean; onCheck(goalId: string): void };

/** The goal under the header: what it is, how far it is, and a way to check now. */
export function GoalStrip({ goal, busy, onCheck }: StripProps) {
  return (
    <section aria-label="Goal" className="flex items-center gap-space-2 border-b border-line px-space-6 py-space-1 text-ui-meta">
      <Target size={12} className="shrink-0 text-accent" aria-hidden="true" />
      <p className="min-w-0 flex-1 truncate">
        <span className="text-ui-strong">Goal</span> {goal.text}
      </p>
      <p className="shrink-0 text-ink-2">{goalProgress(goal)}</p>
      {!goalMet(goal) && !goal.accepted && (
        <button type="button" disabled={busy} onClick={() => onCheck(goal.goalId)} className="h-[22px] shrink-0 rounded-radius-md border border-line bg-surface px-space-2 disabled:opacity-50">
          Check now
        </button>
      )}
    </section>
  );
}

type CardProps = { goal: GoalState; onKeepGoing(goal: GoalState): void; onAccept(goalId: string): void };

/** After a check that did not pass: what failed, and what the user can do. Nothing else ends the run. */
export function GoalCard({ goal, onKeepGoing, onAccept }: CardProps) {
  return (
    <section aria-label="Goal check" className="flex w-full flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-3">
      <div className="flex items-center gap-space-2">
        <CircleAlert size={14} className="text-warn" aria-hidden="true" />
        <h2 className="text-ui-strong">Goal not met yet</h2>
        <p className="text-ui-meta text-ink-2">· {goalProgress(goal)}</p>
      </div>
      <ul className="flex flex-col gap-space-1">
        {goal.checks.map((check, index) => {
          const result = goal.results![index]!;
          return (
            <li key={showCheck(check)} className="flex items-start gap-space-2 text-ui-meta">
              {result.passed ? <CircleCheck size={12} className="mt-[3px] shrink-0 text-accent" aria-hidden="true" /> : <CircleAlert size={12} className="mt-[3px] shrink-0 text-danger" aria-hidden="true" />}
              <span className="min-w-0 flex-1">
                {showCheck(check)}
                {/* What a command printed or a judge wrote is data. */}
                <span className="block text-ink-2">{result.note}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-ui-meta text-ink-2">The run is not complete until the goal is met or you accept it as unmet. To change the goal, type /goal and the new text.</p>
      <div className="flex items-center gap-space-2">
        <button type="button" onClick={() => onKeepGoing(goal)} className="h-[26px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
          Keep going
        </button>
        <button type="button" onClick={() => onAccept(goal.goalId)} className="h-[26px] rounded-radius-md border border-line bg-surface px-space-3">
          Accept as unmet
        </button>
      </div>
    </section>
  );
}
