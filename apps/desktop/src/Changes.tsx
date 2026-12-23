import type { CheckpointFile, Hunk, UndoMode } from "@tandem/core";
import { Check, ChevronLeft, Circle, CircleCheck, ExternalLink, Eye, FileDiff, FilePlus, FileText, TriangleAlert, Undo2, X } from "@wonderblok/icons/react";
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
          <li key={file.path} className="flex min-h-[28px] items-center gap-space-2" title={tilde(file.path)}>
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

/** A line of a diff as people name it: the number it has now, or had before it was removed. */
export type Line = { path: string; line: number; removed: boolean };
type Row = Omit<Line, "path"> & { sign: string; before: number | null; after: number | null; text: string };

function rowsOf(hunk: Hunk): Row[] {
  let before = hunk.oldStart;
  let after = hunk.newStart;
  return hunk.lines.map((text) => {
    const sign = text[0]!;
    const row = { sign, text: text.slice(1), before: sign === "+" ? null : before++, after: sign === "-" ? null : after++ };
    return { ...row, line: (row.after ?? row.before)!, removed: row.after === null };
  });
}

function Diff({ hunks, at, onLine }: { hunks: Hunk[]; at: number; onLine(index: number): void }) {
  let index = 0;
  return (
    <div className="overflow-x-auto rounded-radius-md border border-line font-mono text-ui-code">
      {hunks.map((hunk) => (
        <div key={hunk.newStart} className="w-fit min-w-full">
          <p className="bg-bg px-space-3 text-ink-2">line {hunk.newStart}</p>
          {rowsOf(hunk).map((row) => {
            const mine = index++;
            const here = mine === at;
            return (
              // The keys walk the lines too, so a line needs no stop of its own for the Tab key.
              <p
                key={mine}
                aria-current={here ? "true" : undefined}
                ref={here ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
                onClick={() => onLine(mine)}
                className={`flex gap-space-2 px-space-3 ${row.sign === "+" ? "bg-ok-bg" : row.sign === "-" ? "bg-danger-bg" : ""} ${here ? "shadow-[inset_3px_0_0_var(--color-accent)]" : ""}`}
              >
                <span className="w-[5ch] shrink-0 text-right text-ink-2 select-none">{row.before}</span>
                <span className="w-[5ch] shrink-0 text-right text-ink-2 select-none">{row.after}</span>
                <span className={`w-[8px] shrink-0 select-none ${row.sign === "+" ? "text-ok" : "text-danger"}`}>{row.sign}</span>
                <span className="whitespace-pre">{row.text}</span>
              </p>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// Which files the user has gone through, by checkpoint. A file that is changed again has other counts, so it is new again.
const viewedKey = "tandem.viewed";
const mark = (file: CheckpointFile) => `${file.path} +${file.added} -${file.removed}`;
function storedViewed(): Record<string, string[]> {
  try {
    return { ...(JSON.parse(localStorage.getItem(viewedKey) ?? "{}") as Record<string, string[]>) };
  } catch {
    // Edited by hand: nothing has been viewed.
    return {};
  }
}

type PanelProps = Common & {
  /** It has the window to itself. */
  full: boolean;
  onClose(): void;
  /** Opens a file in an editor; absent where there is no project to look in. */
  onEdit?: ((path: string, app: string) => void) | undefined;
  /** The user wants to say something about this line. */
  onAsk(line: Line): void;
};

export function ChangesPanel(props: PanelProps) {
  const { full, checkpoint, onEdit } = props;
  const files = useFiles(props);
  const [selected, setSelected] = useState("");
  const [at, setAt] = useState(0);
  const [viewed, setViewed] = useState(() => storedViewed()[checkpoint] ?? []);
  const file = files.find((candidate) => candidate.path === selected) ?? files[0];
  const left = files.filter((candidate) => !candidate.undone);
  const seen = (each: CheckpointFile) => viewed.includes(mark(each));
  const rows = file ? file.hunks.flatMap(rowsOf) : [];
  const total = { added: files.reduce((sum, each) => sum + each.added, 0), removed: files.reduce((sum, each) => sum + each.removed, 0) };
  const show = (path: string) => {
    setSelected(path);
    setAt(0);
  };
  /** The file after this one, the first again after the last. */
  const after = (among: CheckpointFile[]) => {
    const from = files.indexOf(file!);
    return [...files.slice(from + 1), ...files.slice(0, from)].find((each) => among.includes(each));
  };
  const nextFile = () => {
    const next = after(files);
    if (next) show(next.path);
  };
  const view = () => {
    const now = seen(file!) ? viewed.filter((each) => each !== mark(file!)) : [...viewed, mark(file!)];
    setViewed(now);
    // Checkpoints are numbered in order, so the oldest ones go.
    localStorage.setItem(viewedKey, JSON.stringify(Object.fromEntries(Object.entries({ ...storedViewed(), [checkpoint]: now }).slice(-20))));
    const next = seen(file!) ? undefined : after(files.filter((each) => !seen(each)));
    if (next) show(next.path);
  };
  const ask = () => {
    const row = rows[at];
    if (row) props.onAsk({ path: file!.path, line: row.line, removed: row.removed });
  };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || !file) return;
      // Letters belong to whatever is being typed in, and to a dialog on top.
      if ((event.target as Element).closest?.("input, textarea, select, [contenteditable]") || document.querySelector('[aria-modal="true"]')) return;
      const act = { j: () => setAt(Math.min(at + 1, rows.length - 1)), k: () => setAt(Math.max(at - 1, 0)), n: nextFile, v: view, c: ask }[event.key];
      if (!act) return;
      event.preventDefault();
      act();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  const hint = "rounded-radius-sm hover:text-ink";
  return (
    <aside aria-label="Changes" className={`@container flex min-h-0 min-w-0 flex-1 flex-col ${full ? "" : "border-l border-line"}`}>
      <header className="flex min-h-[48px] shrink-0 flex-wrap items-center gap-space-2 border-b border-line px-space-4 py-space-2">
        {full && (
          <button type="button" aria-label="Back" onClick={props.onClose} className="flex size-[28px] items-center justify-center">
            <ChevronLeft size={16} />
          </button>
        )}
        <h2 title="Private checkpoint, not git" className="shrink-0 text-ui-strong">
          Changes · {clock(props.at)}
        </h2>
        <Counts file={total} />
        <p className="min-w-0 flex-1 truncate text-ui-meta text-ink-2">
          {files.filter(seen).length} of {plural(files.length)} viewed
        </p>
        {file && onEdit && !(file.created && file.undone) && (
          <span className={`${button.replace("bg-surface", "bg-ground")} relative`}>
            <ExternalLink size={14} aria-hidden="true" />
            <span aria-hidden="true">Open in editor</span>
            <select aria-label="Open in editor" value="" onChange={(event) => onEdit(file.path, event.target.value)} className="absolute inset-0 w-full cursor-default rounded-radius-md opacity-0 focus-visible:opacity-100">
              <option value="" disabled>
                Open in editor
              </option>
              <option value="cursor">Cursor</option>
              <option value="vscode">VS Code</option>
            </select>
          </span>
        )}
        {left.length > 0 && <Undo {...props} label="Undo all" className={button} />}
        <button type="button" aria-label="Close changes" onClick={props.onClose} className="flex size-[28px] items-center justify-center">
          <X size={16} />
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col @min-[720px]:flex-row">
        <div className="flex max-h-[200px] shrink-0 flex-col gap-space-1 overflow-y-auto border-b border-line px-space-2 py-space-3 @min-[720px]:max-h-none @min-[720px]:w-[248px] @min-[720px]:border-r @min-[720px]:border-b-0">
          <h3 className="px-space-2 py-space-1 text-ui-label text-ink-2">Files</h3>
          <ul>
            {files.map((candidate) => {
              const path = short(candidate.path, props.root);
              const state = candidate.undone ? "undone" : candidate.changedSince !== null ? "changed since" : candidate.created ? "new" : "";
              return (
                <li key={candidate.path}>
                  <button
                    type="button"
                    aria-pressed={candidate === file}
                    title={tilde(candidate.path)}
                    onClick={() => show(candidate.path)}
                    className={`flex min-h-[44px] w-full items-center gap-space-2 rounded-radius-md px-space-2 py-space-1 text-left ${candidate === file ? "bg-accent-bg" : "hover:bg-bg"}`}
                  >
                    {seen(candidate) ? <CircleCheck size={16} className="shrink-0 text-ok" aria-hidden="true" /> : <Circle size={16} className="shrink-0 text-ink-2" aria-hidden="true" />}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={`truncate ${candidate === file ? "font-semibold" : ""}`}>{name(candidate.path)}</span>
                      <span className="flex gap-space-1 text-ui-meta text-ink-2">
                        <span className="truncate">{path.slice(0, Math.max(0, path.lastIndexOf("/")))}</span>
                        {state && <span className="shrink-0">{path.includes("/") && "· "}{state}</span>}
                      </span>
                    </span>
                    {seen(candidate) && <span className="sr-only">viewed</span>}
                    <Counts file={candidate} />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        {file && (
          <div className="selectable flex min-h-0 min-w-0 flex-1 flex-col gap-space-3 overflow-y-auto px-space-4 py-space-3">
            <div className="flex flex-wrap items-center gap-space-2">
              <h3 className="min-w-0 flex-1 truncate text-ui-strong">{short(file.path, props.root)}</h3>
              {!file.undone && <Undo {...props} key={file.path} path={file.path} label="Undo this file" className={button} />}
              <button type="button" aria-pressed={seen(file)} onClick={view} className={seen(file) ? button : "h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-small font-semibold text-on-primary"}>
                {seen(file) && <Check size={14} className="text-ok" aria-hidden="true" />}
                {seen(file) ? "Viewed" : "Mark viewed"}
              </button>
            </div>
            <Diff hunks={file.hunks} at={at} onLine={setAt} />
            <p className="flex flex-wrap gap-x-space-3 text-ui-meta text-ink-2">
              <span>J K next line</span>
              <button type="button" onClick={nextFile} className={hint}>N next file</button>
              <button type="button" onClick={view} className={hint}>V mark viewed</button>
              <button type="button" onClick={ask} className={hint}>C ask about this line</button>
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
