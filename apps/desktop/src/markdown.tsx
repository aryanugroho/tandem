import type { ReactNode } from "react";

type Link = (url: string) => void;

// shortcut: one level of lists, no nested lists, no images, no HTML (it is shown as text); upgrade when a real document needs them.
const spans = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]\n]{1,200}\]\([^)\s]{1,2000}\))/g;

function inline(text: string, onLink: Link): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(spans)) {
    out.push(text.slice(at, match.index));
    const [whole] = match;
    if (whole.startsWith("`")) out.push(<code key={match.index} className="rounded-radius-sm bg-bg px-space-1 font-mono text-ui-small">{whole.slice(1, -1)}</code>);
    else if (whole.startsWith("**")) out.push(<strong key={match.index}>{whole.slice(2, -2)}</strong>);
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
const isRule = (line: string) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line);
const startsBlock = (line: string) => /^(#{1,6}\s|```|>\s?|[-*]\s|\d+\.\s|---+\s*$)/.test(line);

/** A Markdown file as elements: every piece of it is text or a React element, never HTML. */
export function Markdown({ text, onLink }: { text: string; onLink: Link }) {
  // shortcut: only the first 5000 lines, each cut at 2000 characters, so a hostile file cannot freeze the panel; page it when a real document is longer.
  const lines = text.replace(/\r\n?/g, "\n").split("\n", 5000).map((line) => line.slice(0, 2000));
  const blocks: ReactNode[] = [];
  for (let at = 0; at < lines.length; ) {
    const line = lines[at]!;
    const key = at;
    if (!line.trim()) {
      at += 1;
    } else if (line.startsWith("```")) {
      let stop = at + 1;
      while (stop < lines.length && !lines[stop]!.startsWith("```")) stop += 1;
      blocks.push(<pre key={key} className="overflow-x-auto rounded-radius-md bg-bg p-space-3 font-mono text-ui-small">{lines.slice(at + 1, stop).join("\n")}</pre>);
      at = stop + 1;
    } else if (/^#{1,6}\s/.test(line)) {
      const level = line.indexOf(" ");
      const body = inline(line.slice(level + 1).trim(), onLink);
      blocks.push(level === 1 ? <h1 key={key} className="text-ui-heading">{body}</h1> : level === 2 ? <h2 key={key} className="text-ui-title">{body}</h2> : <h3 key={key} className="text-ui-strong">{body}</h3>);
      at += 1;
    } else if (/^---+\s*$/.test(line)) {
      blocks.push(<hr key={key} className="border-line" />);
      at += 1;
    } else if (line.trimStart().startsWith("|") && isRule(lines[at + 1] ?? "")) {
      let stop = at + 2;
      while (lines[stop]?.trimStart().startsWith("|")) stop += 1;
      blocks.push(
        <table key={key} className="w-full border-collapse text-ui-small">
          <thead>
            <tr>{cells(line).map((cell, column) => <th key={column} className="border border-line bg-bg px-space-2 py-space-1 text-left font-semibold">{inline(cell, onLink)}</th>)}</tr>
          </thead>
          <tbody>
            {lines.slice(at + 2, stop).map((row, index) => (
              <tr key={index}>{cells(row).map((cell, column) => <td key={column} className="border border-line px-space-2 py-space-1">{inline(cell, onLink)}</td>)}</tr>
            ))}
          </tbody>
        </table>,
      );
      at = stop;
    } else if (/^>\s?/.test(line)) {
      let stop = at;
      while (/^>\s?/.test(lines[stop] ?? "")) stop += 1;
      blocks.push(<blockquote key={key} className="text-ink-2">{inline(lines.slice(at, stop).map((each) => each.replace(/^>\s?/, "")).join(" "), onLink)}</blockquote>);
      at = stop;
    } else if (/^([-*]|\d+\.)\s/.test(line)) {
      const ordered = /^\d/.test(line);
      const item = ordered ? /^\d+\.\s/ : /^[-*]\s/;
      let stop = at;
      while (item.test(lines[stop] ?? "")) stop += 1;
      const items = lines.slice(at, stop).map((each, index) => <li key={index}>{inline(each.replace(item, ""), onLink)}</li>);
      blocks.push(ordered ? <ol key={key} className="list-decimal pl-space-5">{items}</ol> : <ul key={key} className="list-disc pl-space-5">{items}</ul>);
      at = stop;
    } else {
      let stop = at + 1;
      while (lines[stop]?.trim() && !startsBlock(lines[stop]!)) stop += 1;
      blocks.push(<p key={key}>{inline(lines.slice(at, stop).join(" "), onLink)}</p>);
      at = stop;
    }
  }
  return <div className="flex flex-col gap-space-3 text-ui-body">{blocks}</div>;
}
