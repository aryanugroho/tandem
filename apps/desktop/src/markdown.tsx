import { Copy } from "@wonderblok/icons/react";
import { type ReactNode, useMemo, useRef, useState } from "react";

type Link = (url: string) => void;

// shortcut: no images, no HTML (it is shown as text); upgrade when a real document needs them.
// A star next to a space is a star: "2 * 3 * 4" has no emphasis.
const spans = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s](?:[^*]*[^*\s])?\*)|(\[[^\]\n]{1,200}\]\([^)\s]{1,2000}\))/g;

function inline(text: string, onLink: Link): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(spans)) {
    out.push(text.slice(at, match.index));
    const [whole] = match;
    if (whole.startsWith("`")) out.push(<code key={match.index} className="rounded-radius-sm bg-bg px-space-1 font-mono text-ui-small">{whole.slice(1, -1)}</code>);
    else if (whole.startsWith("**")) out.push(<strong key={match.index}>{inline(whole.slice(2, -2), onLink)}</strong>);
    else if (whole.startsWith("*")) out.push(<em key={match.index}>{whole.slice(1, -1)}</em>);
    else {
      const [, label, url] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(whole)!;
      // Only a web address can be followed, and only after the user says so.
      out.push(/^https?:\/\//i.test(url!) ? <button key={match.index} type="button" onClick={() => onLink(url!)} className="text-accent underline">{label}</button> : label);
    }
    at = match.index + whole.length;
  }
  out.push(text.slice(at));
  return out;
}

const cells = (line: string) => line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((cell) => cell.trim());
// Cell by cell: one pattern for the whole line takes seconds on a long run of spaces.
const isRule = (line: string) => cells(line).every((cell) => /^:?-+:?$/.test(cell));
const startsBlock = (line: string) => /^(#{1,6}\s|```|>\s?|[-*]\s|\d+[.)]\s|---+\s*$)/.test(line);

const marker = /^([-*]|\d+[.)])\s+/;
const deepest = 8;

/** `said` is an agent's own words, as in a chat: a paragraph keeps its line breaks, where a file would join its lines. */
function blocksOf(lines: string[], onLink: Link, said: boolean, depth = 0): ReactNode[] {
  const blocks: ReactNode[] = [];
  for (let at = 0; at < lines.length; ) {
    const line = lines[at]!;
    const key = at;
    if (!line.trim()) {
      at += 1;
    } else if (line.startsWith("```")) {
      let stop = at + 1;
      while (stop < lines.length && !lines[stop]!.startsWith("```")) stop += 1;
      const code = lines.slice(at + 1, stop);
      blocks.push(said ? <Code key={key} about={line.slice(3).trim()} lines={code} /> : <pre key={key} className="overflow-x-auto rounded-radius-md bg-bg p-space-3 font-mono text-ui-small">{code.join("\n")}</pre>);
      at = stop + 1;
    } else if (/^#{1,6}\s/.test(line)) {
      const level = line.indexOf(" ");
      const body = inline(line.slice(level + 1).trim(), onLink);
      blocks.push(level === 1 ? <h1 key={key} className="text-ui-heading">{body}</h1> : level === 2 ? <h2 key={key} className="text-ui-title">{body}</h2> : <h3 key={key} className="font-semibold">{body}</h3>);
      at += 1;
    } else if (/^---+\s*$/.test(line)) {
      blocks.push(<hr key={key} className="border-line" />);
      at += 1;
    } else if (line.trimStart().startsWith("|") && isRule(lines[at + 1] ?? "")) {
      let stop = at + 2;
      while (lines[stop]?.trimStart().startsWith("|")) stop += 1;
      blocks.push(
        <div key={key} className={`overflow-x-auto ${said ? "rounded-radius-ml border border-line bg-surface" : ""}`}>
          <table className="w-full border-collapse text-ui-small">
            <thead>
              <tr>{cells(line).map((cell, column) => <th key={column} className={`text-left font-semibold ${said ? "px-space-3 py-space-2" : "border border-line bg-bg px-space-2 py-space-1"}`}>{inline(cell, onLink)}</th>)}</tr>
            </thead>
            <tbody>
              {lines.slice(at + 2, stop).map((row, index) => (
                <tr key={index} className={said ? "border-t border-line" : ""}>{cells(row).map((cell, column) => <td key={column} className={said ? "px-space-3 py-space-2" : "border border-line px-space-2 py-space-1"}>{inline(cell, onLink)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      at = stop;
    } else if (/^>\s?/.test(line)) {
      let stop = at;
      while (/^>\s?/.test(lines[stop] ?? "")) stop += 1;
      blocks.push(<blockquote key={key} className="text-ink-2">{inline(lines.slice(at, stop).map((each) => each.replace(/^>\s?/, "")).join(" "), onLink)}</blockquote>);
      at = stop;
    } else if (marker.test(line) && depth < deepest) {
      const ordered = /^\d/.test(line);
      const items: string[][] = [];
      let stop = at;
      for (; stop < lines.length; stop += 1) {
        const each = lines[stop]!;
        const start = marker.exec(each);
        // Another kind of list is a list of its own.
        if (start && /^\d/.test(each) !== ordered) break;
        if (start) items.push([each.slice(start[0].length)]);
        // What is indented belongs to the item above it, after an empty line too.
        else if (/^\s+\S/.test(each) || (!each.trim() && /^\s+\S/.test(lines[stop + 1] ?? ""))) items.at(-1)!.push(each);
        else break;
      }
      const list = items.map(([first, ...rest], index) => (
        <li key={index}>
          {inline(first!, onLink)}
          {rest.length > 0 && blocksOf(dedent(rest), onLink, said, depth + 1)}
        </li>
      ));
      const spread = said ? "flex flex-col gap-space-1 marker:text-ink-2" : "";
      blocks.push(ordered ? <ol key={key} start={parseInt(line, 10)} className={`list-decimal pl-space-5 ${spread}`}>{list}</ol> : <ul key={key} className={`list-disc pl-space-5 ${spread}`}>{list}</ul>);
      at = stop;
    } else {
      let stop = at + 1;
      while (lines[stop]?.trim() && !startsBlock(lines[stop]!)) stop += 1;
      blocks.push(<p key={key} className={said ? "whitespace-pre-line" : undefined}>{inline(lines.slice(at, stop).join(said ? "\n" : " "), onLink)}</p>);
      at = stop;
    }
  }
  return blocks;
}

const shells = new Set(["sh", "bash", "zsh", "shell", "console", "terminal"]);

/** Code an agent wrote, headed by its file or language. The lines a change adds and removes are marked as such. */
function Code({ about, lines }: { about: string; lines: string[] }) {
  const [, language = "", file = ""] = /^(\S*)\s*(.*)$/.exec(about)!;
  const diff = language === "diff" || language === "patch";
  const kindOf = (line: string) => (diff && !/^(\+\+\+|---) /.test(line) && /^[+-]/.test(line) ? line[0] : "");
  const count = (sign: string) => lines.filter((line) => kindOf(line) === sign).length;
  return (
    <div className="flex flex-col overflow-hidden rounded-radius-ml border border-line bg-surface">
      <div className="flex items-center gap-space-2 border-b border-line py-[6px] pr-[6px] pl-space-3">
        <span className="min-w-0 flex-1 truncate font-mono text-ui-code">{file || (shells.has(language) ? "Terminal" : language || "Code")}</span>
        {diff && (
          <span className="shrink-0 text-ui-small">
            <span className="text-ok">+{count("+")}</span> <span className="text-danger">−{count("-")}</span>
          </span>
        )}
        <button type="button" aria-label="Copy code" onClick={() => void navigator.clipboard.writeText(lines.join("\n"))} className="flex size-[24px] shrink-0 items-center justify-center text-ink-2">
          <Copy size={14} aria-hidden="true" />
        </button>
      </div>
      <pre className="overflow-x-auto py-space-2 font-mono text-ui-code">
        <code className="block w-max min-w-full">
          {lines.map((line, index) => (
            <span key={index} className={`block min-h-[20px] px-space-3 ${{ "+": "bg-ok-bg", "-": "bg-danger-bg" }[kindOf(line)!] ?? ""}`}>
              {line}
              {"\n"}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

function dedent(lines: string[]) {
  const by = Math.min(...lines.filter((line) => line.trim()).map((line) => line.search(/\S/)));
  return lines.map((line) => line.slice(by));
}

/** Markdown as elements: every piece of it is text or a React element, never HTML. */
export function Markdown({ text, onLink, said = false, large = false }: { text: string; onLink: Link; said?: boolean; /** The size of the chat, a point above the app's. */ large?: boolean }) {
  // A chat draws again with every word that streams in, and its older answers have not changed.
  const follow = useRef(onLink);
  follow.current = onLink;
  const blocks = useMemo(() => {
    // shortcut: only the first 5000 lines, each cut at 2000 characters, so a hostile file cannot freeze the panel; page it when a real document is longer.
    // What an agent said is never cut: past 100,000 characters it is shown as plain text instead.
    if (said && text.length > 100_000) return <p className="whitespace-pre-wrap">{text}</p>;
    const lines = text.replace(/\r\n?/g, "\n").split("\n", said ? undefined : 5000);
    return blocksOf(said ? lines : lines.map((line) => line.slice(0, 2000)), (url) => follow.current(url), said);
  }, [text, said]);
  return <div className={`flex flex-col gap-space-3 break-words ${large ? "text-chat-body" : "text-ui-body"}`}>{blocks}</div>;
}

/** The words of a link can say anything, so its address is shown before it opens. */
export function LinkQuestion({ url, onOpen, onClose, className }: { url: string; onOpen: Link; onClose(): void; className: string }) {
  return (
    <div className={`flex items-center gap-space-2 text-ui-small ${className}`}>
      <span className="min-w-0 flex-1 truncate">Open {url} in your browser?</span>
      <button type="button" onClick={() => (onOpen(url), onClose())} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
        Open
      </button>
      <button type="button" onClick={onClose} className="h-[28px] rounded-radius-md border border-line px-space-3 text-ui-strong">
        Cancel
      </button>
    </div>
  );
}

/** What an agent said, in the chat or in its thread. */
export function Said({ text, onLink, large = false }: { text: string; onLink: Link; large?: boolean }) {
  const [asked, setAsked] = useState<string>();
  return (
    <>
      <Markdown text={text} onLink={setAsked} said large={large} />
      {asked && <LinkQuestion url={asked} onOpen={onLink} onClose={() => setAsked(undefined)} className="rounded-radius-md border border-line px-space-3 py-space-2" />}
    </>
  );
}
