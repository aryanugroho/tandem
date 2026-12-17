import type { Variant } from "@tandem/core";
import { useState } from "react";
import type { Client } from "./api.ts";
import { BrandMark, StateIcon } from "./parts.tsx";
import { editors } from "./Threads.tsx";
import { duration, spent } from "./view.ts";

type Props = { title: string; variants: Variant[]; client: Client; onOpenThread(id: string): void; onError(cause: unknown): void };

const rows = (variant: Variant) =>
  [
    ...(variant.diff ? [["Diff", `+${variant.diff.added} −${variant.diff.removed} · ${variant.diff.files} ${variant.diff.files === 1 ? "file" : "files"}`]] : []),
    ["Cost", spent(variant.cost ?? null)],
    ["Time", duration(variant.ms)],
  ] as [string, string][];

/** One brief done more than once. Nothing is merged here: the chosen branch is the user's to merge. */
export function Comparison({ title, variants, client, onOpenThread, onError }: Props) {
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <section aria-label={`Comparison: ${title}`} className="flex flex-col gap-space-2">
      <div className="flex gap-space-3 overflow-x-auto">
        {variants.map((variant) => (
          <article key={variant.threadId} aria-label={variant.name} className={`flex min-w-[240px] flex-1 flex-col gap-space-2 rounded-radius-ml border p-space-3 ${chosen === variant.threadId ? "border-accent" : "border-line"}`}>
            <header className="flex items-center gap-space-2">
              <BrandMark model={variant.name} />
              <h4 className="min-w-0 truncate text-ui-strong">{variant.name}</h4>
              {variant.status !== "completed" && (
                <span className="ml-auto flex items-center gap-space-1 text-ui-meta text-ink-2">
                  <StateIcon state={variant.status} size={12} />
                  {variant.status}
                </span>
              )}
            </header>
            <p className="break-words">{variant.summary}</p>
            <dl className="flex flex-col gap-space-1">
              {rows(variant).map(([term, value]) => (
                <div key={term} className="flex justify-between gap-space-3">
                  <dt>{term}</dt>
                  <dd className="text-ui-meta text-ink-2">{value}</dd>
                </div>
              ))}
            </dl>
            {variant.diff?.snippet && <pre className="overflow-x-auto rounded-radius-md bg-ok-bg p-space-2 font-mono text-ui-meta text-ok">{variant.diff.snippet}</pre>}
            <div className="flex flex-wrap items-center gap-space-2">
              {variant.branch && (
                <button type="button" aria-pressed={chosen === variant.threadId} onClick={() => setChosen(variant.threadId)} className="h-[28px] rounded-radius-md border border-line px-space-3">
                  Use this
                </button>
              )}
              <button type="button" onClick={() => onOpenThread(variant.threadId)} className="h-[28px] px-space-2 text-ui-small text-accent">
                Open thread
              </button>
            </div>
            {chosen === variant.threadId && (
              <div role="status" className="flex flex-col gap-space-1 text-ui-meta text-ink-2">
                <p>Its changes are on their own branch. Merge it when you are ready:</p>
                <code className="selectable font-mono break-all">git merge {variant.branch}</code>
                <div className="flex flex-wrap gap-space-2">
                  {editors.map(([app, label]) => (
                    <button key={app} type="button" onClick={() => void client.openWorktree(variant.threadId, app!).catch(onError)} className="text-accent">
                      Open in {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
