import { ChevronLeft, X } from "@wonderblok/icons/react";
import { type ReactNode, useEffect, useState } from "react";
import type { Preview } from "@tandem/core";
import type { Client } from "./api.ts";
import { Markdown } from "./markdown.tsx";

/** What the panel was asked to show: a file in a project's folders, or a listed artifact. */
export type PreviewTarget = { path: string; projectId: string | null };

const names: Record<Preview["kind"], string> = { markdown: "Markdown", html: "HTML", image: "Image", pdf: "PDF", json: "JSON", csv: "Table", text: "Text" };
const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const maxLines = 2000;
const maxRows = 100;
const maxChildren = 100;

// The page's own policy comes first and allows nothing, not even a frame to a local address; any `http-equiv` tag of its own (a refresh, a policy) is dropped; a link goes nowhere, because the frame cannot open a window.
const rules = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'"><base target="_blank">';
const safeHtml = (html: string) => rules + html.replace(/<meta\b[^>]*\bhttp-equiv\b[^>]*>/gi, "");
const maxColumns = 50;

function Code({ text }: { text: string }) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return (
    <div>
      {lines.length > maxLines && <p className="pb-space-2 text-ui-meta text-ink-2">First {maxLines} of {lines.length} lines</p>}
      <pre className="overflow-x-auto rounded-radius-md bg-bg p-space-3 font-mono text-ui-small">
        {lines.slice(0, maxLines).map((line, index) => (
          <div key={index} className="flex gap-space-3">
            <span className="w-[4ch] shrink-0 select-none text-right text-ink-2">{index + 1}</span>
            <span className="whitespace-pre">{line}</span>
          </div>
        ))}
      </pre>
    </div>
  );
}

function csv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (quoted) {
      if (char === '"' && text[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

function Table({ text }: { text: string }) {
  const [head = [], ...rows] = csv(text);
  const cut = (row: string[]) => row.slice(0, maxColumns);
  return (
    <div>
      <p className="pb-space-2 text-ui-meta text-ink-2">
        {rows.length} {rows.length === 1 ? "row" : "rows"}
        {rows.length > maxRows && ` · first ${maxRows} shown`}
      </p>
      <table className="w-full border-collapse text-ui-small">
        <thead>
          <tr>{cut(head).map((cell, column) => <th key={column} className="border border-line bg-bg px-space-2 py-space-1 text-left font-semibold">{cell}</th>)}</tr>
        </thead>
        <tbody>
          {rows.slice(0, maxRows).map((row, index) => (
            <tr key={index}>{cut(row).map((cell, column) => <td key={column} className="border border-line px-space-2 py-space-1">{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Node({ name, value, open }: { name: string; value: unknown; open: boolean }) {
  // Children are made only once opened, so a deep or wide file costs nothing until it is looked into.
  const [shown, setShown] = useState(open);
  if (value === null || typeof value !== "object") {
    return (
      <div className="font-mono text-ui-small">
        <span className="text-ink-2">{name}: </span>
        {JSON.stringify(value)}
      </div>
    );
  }
  const entries = Object.entries(value);
  return (
    <div className="font-mono text-ui-small">
      <button type="button" aria-expanded={shown} onClick={() => setShown(!shown)} className="text-left">
        <span className="text-ink-2">{name}</span> {Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}
      </button>
      {shown && (
        <div className="flex flex-col pl-space-4">
          {entries.slice(0, maxChildren).map(([key, child]) => (
            <Node key={key} name={key} value={child} open={false} />
          ))}
          {entries.length > maxChildren && <span className="text-ink-2">and {entries.length - maxChildren} more</span>}
        </div>
      )}
    </div>
  );
}

function Json({ text }: { text: string }) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return (
      <div className="flex flex-col gap-space-2">
        <p className="text-ui-meta text-ink-2">Not valid JSON, shown as text.</p>
        <Code text={text} />
      </div>
    );
  }
  return <Node name="root" value={value} open />;
}

function Picture({ file }: { file: Preview }) {
  const [fit, setFit] = useState(true);
  return (
    <div className="flex flex-col gap-space-2">
      <button type="button" onClick={() => setFit(!fit)} className="flex h-[28px] w-max items-center rounded-radius-md border border-line px-space-3 text-ui-strong">
        {fit ? "Fit" : "100%"}
      </button>
      <div className="overflow-auto">
        <img alt={file.name} src={`data:${file.mime};base64,${file.data}`} className={fit ? "max-w-full" : "max-w-none"} />
      </div>
    </div>
  );
}

function Pdf({ file }: { file: Preview }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.data!), (char) => char.charCodeAt(0))], { type: "application/pdf" }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return url ? <iframe title={file.name} src={url} className="h-[640px] w-full rounded-radius-md border border-line" /> : null;
}

function body(file: Preview, onLink: (url: string) => void): ReactNode {
  switch (file.kind) {
    case "markdown":
      return <Markdown text={file.text!} onLink={onLink} />;
    case "html":
      return (
        <div className="flex flex-col gap-space-2">
          <p className="rounded-radius-md bg-warn-bg px-space-3 py-space-2 text-ui-small text-warn-ink">Shown in a sandbox: scripts and network are off.</p>
          <iframe title={file.name} sandbox="" srcDoc={safeHtml(file.text!)} className="h-[560px] w-full rounded-radius-md border border-line bg-surface" />
        </div>
      );
    case "image":
      return <Picture file={file} />;
    case "pdf":
      return <Pdf file={file} />;
    case "json":
      return <Json text={file.text!} />;
    case "csv":
      return <Table text={file.text!} />;
    case "text":
      return <Code text={file.text!} />;
  }
}

type Props = { client: Client; target: PreviewTarget; full: boolean; onShow(): void; onLink(url: string): void; onClose(): void };

/** Any file an agent kept or a chat names, read by the daemon under the rules agents are under, and shown here without leaving Tandem. */
export function PreviewPanel({ client, target, full, onShow, onLink, onClose }: Props) {
  const [state, setState] = useState<{ file: Preview } | { error: string } | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [asked, setAsked] = useState<string>();
  useEffect(() => {
    let current = true;
    setState(undefined);
    setAsked(undefined);
    client.preview(target.path, target.projectId).then(
      (file) => current && setState({ file }),
      (error: Error) => current && setState({ error: error.message }),
    );
    return () => {
      current = false;
    };
  }, [client, target, attempt]);
  const name = target.path.split("/").at(-1)!;
  const file = state && "file" in state ? state.file : undefined;
  return (
    <aside aria-label="Preview" className={full ? "flex min-h-0 flex-1 flex-col" : "flex w-[560px] shrink-0 flex-col border-l border-line"}>
      <header className="flex shrink-0 items-start gap-space-2 border-b border-line px-space-3 py-space-3">
        {full && (
          <button type="button" aria-label="Back" onClick={onClose} className="flex size-[28px] items-center justify-center">
            <ChevronLeft size={16} />
          </button>
        )}
        <span className="min-w-0 flex-1">
          <h2 className="truncate text-ui-title">{file?.name ?? name}</h2>
          {file && <span className="block text-ui-meta text-ink-2">{names[file.kind]} · {size(file.size)} · read only</span>}
        </span>
        <button type="button" onClick={onShow} className="flex h-[28px] shrink-0 items-center rounded-radius-md border border-line px-space-3 text-ui-strong">
          Show in Finder
        </button>
        {!full && (
          <button type="button" aria-label="Close preview" onClick={onClose} className="flex size-[28px] items-center justify-center">
            <X size={16} />
          </button>
        )}
      </header>
      {asked && (
        <div className="flex shrink-0 items-center gap-space-2 border-b border-line px-space-4 py-space-2 text-ui-small">
          <span className="min-w-0 flex-1 truncate">Open {asked} in your browser?</span>
          <button type="button" onClick={() => (onLink(asked), setAsked(undefined))} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
            Open
          </button>
          <button type="button" onClick={() => setAsked(undefined)} className="h-[28px] rounded-radius-md border border-line px-space-3 text-ui-strong">
            Cancel
          </button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-space-4">
        {state === undefined && <p className="text-ui-small text-ink-2">Reading {name}</p>}
        {state && "error" in state && (
          <div className="flex flex-col items-start gap-space-3">
            <p className="w-full rounded-radius-md bg-danger-bg p-space-3 text-ui-small text-danger">{state.error}</p>
            <button type="button" onClick={() => setAttempt(attempt + 1)} className="h-[28px] rounded-radius-md border border-line px-space-3 text-ui-strong">
              Try again
            </button>
          </div>
        )}
        {file && body(file, setAsked)}
      </div>
    </aside>
  );
}
