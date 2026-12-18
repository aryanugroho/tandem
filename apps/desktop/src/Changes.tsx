import type { CheckpointFile, Hunk, UndoMode } from "@tandem/core";
import { ChevronLeft, CircleCheck, Eye, FileDiff, FilePlus, FileText, TriangleAlert, Undo2, X } from "@wonderblok/icons/react";
import { useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { clock, tilde } from "./view.ts";

type Common = {
  client: Client;
  checkpoint: number;
  version: number;
  at: number;
  /** The project folder, so its files show by their own path. */
  root: string | undefined;
  /** An undo or redo went through; the conversation has a new event. */
  onDone(): void;
  onError(cause: unknown): void;
};

function useFiles({ client, checkpoint, version, onError }: Common) {
  const [files, setFiles] = useState<CheckpointFile[]>([]);
  useEffect(() => {
    let current = true;
    client.checkpoint(checkpoint).then((found) => current && setFiles(found.files), onError);
    return () => {
      current = false;
    };
  }, [client, checkpoint, version, onError]);
  return files;
}

const short = (path: string, root: string | undefined) => (root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : tilde(path));
const name = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const plural = (count: number) => `${count} file${count === 1 ? "" : "s"}`;
const button = "flex h-[28px] items-center gap-space-2 rounded-radius-md border border-line bg-surface px-space-3 text-ui-small";

function Counts({ file }: { file: Pick<CheckpointFile, "added" | "removed"> }) {
  return (
    <span className="shrink-0 text-ui-meta tabular-nums">
      <span className="text-ok">+{file.added}</span>
      {file.removed > 0 && <span className="text-danger"> −{file.removed}</span>}
    </span>
  );
}

/**
 * The undo button. It reads the files first: when one was changed since, the user chooses what happens
 * to it, and nothing is overwritten without that choice.
 */
function Undo({ label, path, client, checkpoint, root, onDone, onError, className }: Common & { label: string; path?: string; className: string }) {
  const [asking, setAsking] = useState<CheckpointFile[] | null>(null);
  const run = (mode: UndoMode) => {
    setAsking(null);
    client.undo(checkpoint, mode, path).then(onDone, onError);
  };
  const start = () =>
    client.checkpoint(checkpoint).then(({ files }) => {
      const wanted = files.filter((file) => !file.undone && (path === undefined || file.path === path));
      if (wanted.some((file) => file.changedSince !== null)) setAsking(wanted);
      else run("safe");
    }, onError);
  const changed = asking?.filter((file) => file.changedSince !== null) ?? [];
  const safe = (asking?.length ?? 0) - changed.length;
  return (
    <>
      <button type="button" onClick={() => void start()} className={className}>
        <Undo2 size={14} aria-hidden="true" />
        {label}
      </button>
      {asking && (
        <section
          aria-label="Changed since"
          ref={(node) => node?.scrollIntoView({ block: "nearest" })}
          className="order-last flex w-full basis-full flex-col gap-space-2 rounded-radius-ml bg-warn-bg p-space-3 text-left">
          <p className="flex items-center gap-space-2 text-ui-strong">
            <TriangleAlert size={14} className="text-warn" aria-hidden="true" />
            {plural(changed.length)} changed after Tandem wrote {changed.length === 1 ? "it" : "them"}
          </p>
          <p>Undo would throw those later edits away. Pick what to do with them.</p>
          <ul>
            {asking.map((file) => (
              <li key={file.path} className="flex items-center gap-space-2">
                {file.changedSince === null ? (
                  <CircleCheck size={14} className="shrink-0 text-ok" aria-hidden="true" />
                ) : (
                  <TriangleAlert size={14} className="shrink-0 text-warn" aria-hidden="true" />
                )}
                <span className="truncate">{short(file.path, root)}</span>
                <span className="ml-auto shrink-0 text-ui-meta text-ink-2">
                  {file.changedSince === null ? "as Tandem wrote it, safe to undo" : `changed at ${clock(file.changedSince)}`}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-space-2">
            {safe > 0 && (
              <button type="button" onClick={() => run("keep")} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
                Undo {plural(safe)}, keep my edit
              </button>
            )}
            <button type="button" onClick={() => run("discard")} className={`${button} text-danger`}>
              Undo {asking.length === 1 ? "it" : "all"}, discard my edit
            </button>
            <button type="button" onClick={() => setAsking(null)} className="ml-auto h-[28px] px-space-2">
              Cancel
            </button>
          </div>
        </section>
      )}
    </>
  );
}

export function ChangesCard(props: Common & { onReview(): void }) {
  const { root } = props;
  const files = useFiles(props);
  if (!files.length) return null;
  const undone = files.filter((file) => file.undone);
  const total = { added: files.reduce((sum, file) => sum + file.added, 0), removed: files.reduce((sum, file) => sum + file.removed, 0) };
  return (
    <section aria-label="Changed files" className={`flex flex-wrap items-center gap-space-2 rounded-radius-ml border border-line p-space-3 ${undone.length ? "bg-bg" : "bg-surface"}`}>
      <FileDiff size={16} className="text-ink-2" aria-hidden="true" />
      {undone.length ? (
        <h2 className="text-ui-strong">
          Undid {undone.length} of {plural(files.length)}
        </h2>
      ) : (
        <>
          <h2 className="text-ui-strong">Changed {plural(files.length)}</h2>
          <Counts file={total} />
        </>
      )}
      <p className="text-ui-meta text-ink-2">· checkpoint {clock(props.at)}</p>
      <div className="ml-auto flex gap-space-2">
        <button type="button" onClick={props.onReview} className={button}>
          <Eye size={14} aria-hidden="true" />
          Review diff
        </button>
        {undone.length > 0 && (
          <button type="button" onClick={() => void props.client.redo(props.checkpoint).then(props.onDone, props.onError)} className={button}>
            Redo
          </button>
        )}
      </div>
      {undone.length < files.length && <Undo {...props} label={undone.length ? "Undo the rest" : "Undo"} className={button} />}
      <ul className="w-full">
        {files.map((file) => (
          <li key={file.path} className="flex min-h-[26px] items-center gap-space-2" title={tilde(file.path)}>
            {file.created ? <FilePlus size={14} className="text-ink-2" aria-hidden="true" /> : <FileText size={14} className="text-ink-2" aria-hidden="true" />}
            <span className="truncate">{short(file.path, root)}</span>
            <span className="ml-auto flex items-center gap-space-2 text-ui-meta text-ink-2">
              {file.undone ? (
                file.created ? "removed" : "put back"
              ) : (
                <>
                  {undone.length > 0 && "kept with your edit"}
                  {file.created && "new"}
                  <Counts file={file} />
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Diff({ hunks }: { hunks: Hunk[] }) {
  return (
    <div className="overflow-x-auto rounded-radius-md border border-line font-mono text-ui-code">
      {hunks.map((hunk) => {
        let before = hunk.oldStart;
        let after = hunk.newStart;
        return (
          <div key={hunk.newStart}>
            <p className="bg-bg px-space-2 text-ink-2">line {hunk.newStart}</p>
            {hunk.lines.map((line, index) => {
              const sign = line[0];
              return (
                <p key={index} className={`flex gap-space-2 px-space-2 ${sign === "+" ? "bg-ok-bg" : sign === "-" ? "bg-danger-bg" : ""}`}>
                  <span className="w-[32px] shrink-0 text-right text-ink-2 select-none">{sign === "+" ? "" : before++}</span>
                  <span className="w-[32px] shrink-0 text-right text-ink-2 select-none">{sign === "-" ? "" : after++}</span>
                  <span className="w-[8px] shrink-0 select-none">{sign}</span>
                  <span className="whitespace-pre">{line.slice(1)}</span>
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function ChangesPanel(props: Common & { full: boolean; onClose(): void }) {
  const { full } = props;
  const files = useFiles(props);
  const [selected, setSelected] = useState("");
  const file = files.find((candidate) => candidate.path === selected) ?? files[0];
  const left = files.filter((candidate) => !candidate.undone);
  return (
    <aside aria-label="Changes" className={full ? "flex min-h-0 flex-1 flex-col" : "flex w-[520px] shrink-0 flex-col border-l border-line"}>
      <header className="flex h-[48px] shrink-0 items-center gap-space-2 px-space-3">
        <button type="button" aria-label={full ? "Back" : "Back to threads"} onClick={props.onClose} className="flex size-[26px] items-center justify-center">
          <ChevronLeft size={16} />
        </button>
        <h2 className="text-ui-strong">Changes · {clock(props.at)}</h2>
        <button type="button" aria-label="Close changes" onClick={props.onClose} className="ml-auto flex size-[26px] items-center justify-center">
          <X size={16} />
        </button>
      </header>
      <div className="selectable flex flex-1 flex-col gap-space-3 overflow-y-auto px-space-4 pb-space-4">
        <p className="text-ui-meta text-ink-2">Private checkpoint, not git</p>
        <ul className="border-b border-line pb-space-2">
          {files.map((candidate) => (
            <li key={candidate.path}>
              <button
                type="button"
                aria-pressed={candidate === file}
                onClick={() => setSelected(candidate.path)}
                className={`flex h-[28px] w-full items-center gap-space-2 rounded-radius-md px-space-2 text-left ${candidate === file ? "bg-bg" : ""}`}
              >
                <span className="truncate">{short(candidate.path, props.root)}</span>
                <span className="ml-auto flex items-center gap-space-2 text-ui-meta text-ink-2">
                  {candidate.undone ? "undone" : candidate.changedSince === null ? candidate.created && "new" : "changed since"}
                  <Counts file={candidate} />
                </span>
              </button>
            </li>
          ))}
        </ul>
        {file && (
          <>
            <div className="flex flex-wrap items-center gap-space-2">
              <h3 className="truncate text-ui-strong">{name(file.path)}</h3>
              {!file.undone && <Undo {...props} key={file.path} path={file.path} label="Undo this file" className="ml-auto flex h-[28px] items-center gap-space-2 px-space-2 text-ui-small" />}
            </div>
            <Diff hunks={file.hunks} />
          </>
        )}
      </div>
      {left.length > 0 && (
        <footer className="flex flex-wrap items-center gap-space-2 border-t border-line px-space-4 py-space-3">
          <p className="text-ui-meta text-ink-2">Undo puts {plural(left.length)} back as before {clock(props.at)}.</p>
          <div className="ml-auto flex">
            <Undo {...props} label="Undo all" className={button} />
          </div>
        </footer>
      )}
    </aside>
  );
}
