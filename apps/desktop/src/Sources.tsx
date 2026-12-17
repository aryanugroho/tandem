import { ChevronLeft, ExternalLink, FileText, PanelRight, X } from "@wonderblok/icons/react";
import { fileRefs, readAs, type Source, tilde } from "./view.ts";

// Only what matched as an address gets here.
const host = (url: string) => url.split("/")[2]!;
const name = (file: string) => file.split("/").at(-1)!;
const chip = "flex h-[26px] items-center gap-space-1 rounded-radius-full border border-line px-space-2 text-ui-small";

/** The first letter of where a source came from. */
function Mark({ source }: { source: Source }) {
  return (
    <span className="flex size-[18px] shrink-0 items-center justify-center rounded-radius-sm bg-accent-bg text-ui-meta font-semibold text-accent" aria-hidden="true">
      {(source.kind === "link" ? host(source.target) : name(source.target)).charAt(0).toUpperCase()}
    </span>
  );
}

/** A card for each address in a message. Nothing is fetched: only the address itself is shown. */
export function LinkCards({ links, onOpen }: { links: string[]; onOpen(url: string): void }) {
  return links.map((url) => (
    <div key={url} className="flex max-w-[480px] items-center gap-space-3 rounded-radius-ml border border-line p-space-3">
      <Mark source={{ kind: "link", target: url }} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui-strong">{host(url)}</span>
        <span className="block truncate text-ui-meta text-ink-2">{url}</span>
      </span>
      <button type="button" aria-label={`Open ${url}`} onClick={() => onOpen(url)} className="flex size-[26px] shrink-0 items-center justify-center">
        <ExternalLink size={14} />
      </button>
    </div>
  ));
}

type ChipsProps = { text: string; sources: Source[]; listed: boolean; onSources(sources: Source[]): void; onFile: ((file: string) => void) | undefined };

/** Under an answer: what it drew on, and the places in files it names. */
export function AnswerChips({ text, sources, listed, onSources, onFile }: ChipsProps) {
  const places = onFile ? fileRefs(text).flatMap((ref) => (readAs(ref, sources) ? [{ ref, file: readAs(ref, sources)! }] : [])) : [];
  if (!(listed && sources.length) && !places.length) return null;
  return (
    <div className="flex flex-wrap gap-space-2">
      {listed && sources.length > 0 && (
        <button type="button" onClick={() => onSources(sources)} className={chip}>
          {sources.slice(0, 3).map((source) => (
            <Mark key={source.target} source={source} />
          ))}
          {sources.length} {sources.length === 1 ? "source" : "sources"}
        </button>
      )}
      {places.map(({ ref, file }) => (
        <button key={ref} type="button" title="Show in Finder" onClick={() => onFile!(file)} className={chip}>
          <FileText size={12} className="text-ink-2" aria-hidden="true" />
          {name(ref)}
        </button>
      ))}
    </div>
  );
}

/** A document an agent wrote and kept. */
export function DocumentCard({ title, version, onOpen }: { title: string; version: number; onOpen(): void }) {
  return (
    <section aria-label={title} className="flex max-w-[560px] items-center gap-space-3 rounded-radius-ml border border-line p-space-3">
      <FileText size={20} className="shrink-0 text-ink-2" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-space-2">
          <span className="truncate text-ui-strong">{title.replace(/\.[a-z]+$/i, "")}</span>
          <span className="shrink-0 rounded-radius-full bg-accent-bg px-space-2 text-ui-meta text-accent">Version {version}</span>
        </span>
        <span className="block text-ui-meta text-ink-2">Document</span>
      </span>
      <button type="button" onClick={onOpen} className="flex h-[28px] items-center gap-space-1 rounded-radius-md border border-line px-space-3">
        Open
        <PanelRight size={14} aria-hidden="true" />
      </button>
    </section>
  );
}

type PanelProps = { sources: Source[]; full: boolean; onOpen(source: Source): void; onClose(): void };

export function SourcesPanel({ sources, full, onOpen, onClose }: PanelProps) {
  const title = `${sources.length} ${sources.length === 1 ? "source" : "sources"}`;
  return (
    <aside aria-label="Sources" className={full ? "flex min-h-0 flex-1 flex-col" : "flex w-[400px] shrink-0 flex-col border-l border-line"}>
      <header className="flex h-[48px] shrink-0 items-center gap-space-2 px-space-3">
        <button type="button" aria-label="Back" onClick={onClose} className="flex size-[26px] items-center justify-center">
          <ChevronLeft size={16} />
        </button>
        <h2 className="flex-1 text-ui-strong">{title}</h2>
        {!full && (
          <button type="button" aria-label="Close sources" onClick={onClose} className="flex size-[26px] items-center justify-center">
            <X size={16} />
          </button>
        )}
      </header>
      <ul className="flex flex-col divide-y divide-line overflow-y-auto px-space-4 pb-space-4">
        {sources.map((source) => (
          <li key={source.target}>
            <button type="button" onClick={() => onOpen(source)} className="flex w-full flex-col gap-space-1 py-space-3 text-left">
              <span className="flex items-center gap-space-2 text-ui-meta text-ink-2">
                <Mark source={source} />
                {source.kind === "link" ? host(source.target) : "this Mac"}
              </span>
              <span className="truncate text-ui-strong">{source.kind === "link" ? source.target : name(source.target)}</span>
              {source.kind === "file" && <span className="truncate text-ui-meta text-ink-2">{tilde(source.target)}</span>}
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
