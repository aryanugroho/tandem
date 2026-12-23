import type { Artifact } from "@tandem/core";
import { MessageCircle, ScanSearch, X } from "@wonderblok/icons/react";
import { type ReactNode, useState } from "react";
import { BrandMark } from "./parts.tsx";
import { tilde } from "./view.ts";

const names: Record<string, string> = { tandem: "Tandem", "claude-code": "Claude Code", antigravity: "Antigravity", codex: "Codex CLI" };
const vendors: Record<string, string> = { "claude-code": "anthropic", antigravity: "google", codex: "openai" };
const day = (at: number) => new Date(at).toLocaleDateString("en", { day: "numeric", month: "short" });

/** The right panel's tabs. */
export function PanelTabs({ tab, counts, onTab }: { tab: PanelTab; counts: Record<Exclude<PanelTab, "browser">, number>; onTab(tab: PanelTab): void }) {
  return (
    <div className="flex gap-space-2">
      {(["threads", "artifacts", "browser"] as const).map((each) => (
        <button
          key={each}
          type="button"
          aria-pressed={tab === each}
          onClick={() => onTab(each)}
          className={`flex h-[28px] items-center gap-space-1 border-b-2 px-space-1 text-ui-strong ${tab === each ? "border-ink" : "border-transparent text-ink-2"}`}
        >
          {each === "threads" ? "Threads" : each === "artifacts" ? "Artifacts" : "Browser"}
          {each !== "browser" && <span className="text-ui-meta font-normal text-ink-2"> {counts[each]}</span>}
        </button>
      ))}
    </div>
  );
}
export type PanelTab = "threads" | "artifacts" | "browser";

function Choice({ on, onClick, children }: { on: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`flex h-[24px] items-center gap-space-1 rounded-radius-full border px-space-2 ${on ? "border-transparent bg-bg font-semibold" : "border-line"}`}>
      {children}
    </button>
  );
}

type Props = {
  items: Artifact[];
  /** The open project; without one, everything is shown. */
  projectId: string | null;
  full: boolean;
  tabs: ReactNode;
  onShow(artifact: Artifact): void;
  onClose(): void;
};

export function ArtifactsPanel({ items, projectId, full, tabs, onShow, onClose }: Props) {
  const [everywhere, setEverywhere] = useState(false);
  const [from, setFrom] = useState<string>();
  const scoped = projectId && !everywhere ? items.filter((each) => each.projectId === projectId) : items;
  const sources = [...new Set(scoped.map((each) => each.tool))];
  const shown = from && sources.includes(from) ? [from] : sources;
  return (
    <aside aria-label="Artifacts" className={full ? "flex min-h-0 flex-1 flex-col" : "flex w-[400px] shrink-0 flex-col border-l border-line"}>
      <header className={`flex h-[48px] shrink-0 items-center justify-between px-space-3 ${full ? "sr-only" : ""}`}>
        {tabs}
        {!full && (
          <button type="button" aria-label="Close artifacts" onClick={onClose} className="flex size-[28px] items-center justify-center">
            <X size={16} />
          </button>
        )}
      </header>
      <div className="flex flex-col gap-space-4 overflow-y-auto px-space-4 pt-space-1 pb-space-4">
        {projectId && (
          <div className="flex gap-space-1">
            <Choice on={!everywhere} onClick={() => setEverywhere(false)}>
              This project
            </Choice>
            <Choice on={everywhere} onClick={() => setEverywhere(true)}>
              All projects
            </Choice>
          </div>
        )}
        {sources.length > 1 && (
          <div className="flex flex-wrap gap-space-1">
            <Choice on={shown.length > 1} onClick={() => setFrom(undefined)}>
              All
            </Choice>
            {sources.map((source) => (
              <Choice key={source} on={shown.length === 1 && shown[0] === source} onClick={() => setFrom(source)}>
                {vendors[source] && <BrandMark model={vendors[source]} />}
                {names[source]}
              </Choice>
            ))}
          </div>
        )}
        {scoped.length === 0 && <p className="text-ui-meta text-ink-2">Plans, documents and conversations worth keeping show up here.</p>}
        {shown.map((source) => {
          const group = scoped.filter((each) => each.tool === source);
          return (
            <details key={source} open>
              <summary className="text-ui-label text-ink-2">
                From {names[source]} · {group.length}
              </summary>
              <ul className="flex flex-col gap-space-1 pt-space-1">
                {group.map((each) => (
                  <li key={each.source}>
                    <button type="button" title="Show in Finder" onClick={() => onShow(each)} className="flex w-full items-start gap-space-2 rounded-radius-md p-space-2 text-left hover:bg-bg">
                      <span className="flex h-[19px] items-center">{vendors[source] && <BrandMark model={vendors[source]} />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-ui-strong">{each.title}</span>
                        <span className="block truncate text-ui-meta text-ink-2">
                          {[each.kind, each.messages > 0 && `${each.messages} ${each.messages === 1 ? "message" : "messages"}`, !each.copied && "linked", tilde(each.source)].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className="text-ui-meta text-ink-2">{day(each.at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
      </div>
      {full && (
        <button type="button" onClick={onClose} className="mx-auto mt-auto mb-space-3 flex h-[32px] shrink-0 items-center gap-space-2 rounded-radius-full bg-bg px-space-3 text-ui-body">
          <MessageCircle size={14} aria-hidden="true" />
          Back to the chat
        </button>
      )}
    </aside>
  );
}

/** Offered in a project chat when other tools did work there that Tandem does not list yet. */
export function FoundCard({ count, project, busy, onUse }: { count: number; project: string; busy: boolean; onUse(mode: "copy" | "link"): void }) {
  return (
    <section aria-label="Work from other tools" className="flex flex-col gap-space-2 rounded-radius-ml bg-bg p-space-4">
      <h3 className="flex items-center gap-space-2 text-ui-strong">
        <ScanSearch size={16} className="text-accent" aria-hidden="true" />
        Found {count} {count === 1 ? "piece" : "pieces"} of work from other tools for {project}
      </h3>
      <p className="text-ink-2">Copy them into storage so that threads can read them, or only list them under Artifacts and leave them where they are.</p>
      <div className="flex gap-space-2">
        <button type="button" disabled={busy} onClick={() => onUse("copy")} className="h-[28px] rounded-radius-md bg-primary px-space-3 font-semibold text-on-primary disabled:opacity-40">
          Import into storage
        </button>
        <button type="button" disabled={busy} onClick={() => onUse("link")} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3 disabled:opacity-40">
          Use as they are
        </button>
      </div>
    </section>
  );
}
