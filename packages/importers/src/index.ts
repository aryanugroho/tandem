// Reads what other tools kept on this machine. These are their private formats, which can change
// without notice: everything here only reads, and says so when it does not recognize something.
import { createReadStream } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { text as textFrom } from "node:stream/consumers";
import { isNeverRead, redact } from "@tandem/tools";

export const tools = ["claude-code", "antigravity", "codex"] as const;
export type Tool = (typeof tools)[number];
export const toolNames: Record<Tool, string> = { "claude-code": "Claude Code", antigravity: "Antigravity", codex: "Codex CLI" };

/** The folders each tool keeps its work in. */
export type Roots = Record<Tool, string[]>;
export const defaultRoots = (home: string): Roots => ({
  "claude-code": [path.join(home, ".claude")],
  antigravity: [path.join(home, ".gemini", "antigravity"), path.join(home, ".gemini", "antigravity-cli")],
  codex: [path.join(home, ".codex")],
});

export type ItemKind = "session" | "plan" | "artifact";
export type Item = {
  tool: Tool;
  kind: ItemKind;
  /** The tool's folder it was found in; it is read only if it is really below this. */
  root: string;
  path: string;
  title: string;
  at: number;
  /** The folder the work was done in, when the tool says. */
  cwd: string | null;
  bytes: number;
};
export type Scan = { tool: Tool; root: string; items: Item[]; problems: string[] };

// Read line by line, so this only stops something that is plainly not a transcript. Long sessions reach hundreds of MB.
const maxSourceBytes = 2 * 1024 ** 3;
const maxTextChars = 1024 * 1024;
/** How far into a transcript its folder and title are looked for. */
const headLines = 200;

type Turn = { role: "user" | "assistant"; text: string; line: number };
type Line = { record: Record<string, unknown>; line: number };

/** The records of a JSON lines file; lines that are not an object are left out. */
async function* records(file: string): AsyncGenerator<Line> {
  const input = createReadStream(file, "utf8");
  let line = 0;
  try {
    for await (const text of createInterface({ input, crlfDelay: Infinity })) {
      line++;
      let record: unknown;
      try {
        record = JSON.parse(text);
      } catch {
        continue;
      }
      if (record && typeof record === "object") yield { record: record as Record<string, unknown>, line };
    }
  } finally {
    // Stopping at the head must not leave the file open.
    input.destroy();
  }
}

const object = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});
const string = (value: unknown) => (typeof value === "string" ? value : "");
/** The text of a message whose content is a string or a list of typed blocks. */
const textOf = (content: unknown) =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((block) => (/^(text|input_text|output_text)$/.test(string(object(block)["type"])) ? string(object(block)["text"]) : "")).filter(Boolean).join("\n")
      : "";

// What a tool wrote into the user's turn on their behalf is not what they said.
const spoken = (text: string) =>
  text.replace(/<(system-reminder|local-command-[a-z]+|command-[a-z]+)>[\s\S]*?<\/\1>/g, "").trim();

type Format = {
  /** The turn a record holds, if it is one; its text is empty when nothing in it was said. */
  turn(record: Record<string, unknown>): Omit<Turn, "line"> | null;
  cwd(record: Record<string, unknown>): string;
  title(record: Record<string, unknown>): string;
};

const formats: Record<Tool, Format> = {
  "claude-code": {
    turn(record) {
      const role = record["type"];
      if ((role !== "user" && role !== "assistant") || record["isMeta"] || record["isSidechain"]) return null;
      return { role, text: spoken(textOf(object(record["message"])["content"])) };
    },
    cwd: (record) => string(record["cwd"]),
    title: (record) => (record["type"] === "custom-title" ? string(record["customTitle"]) : ""),
  },
  antigravity: {
    turn(record) {
      const content = string(record["content"]);
      if (record["type"] === "USER_INPUT") {
        return { role: "user", text: (/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content)?.[1] ?? content).trim() };
      }
      return record["type"] === "PLANNER_RESPONSE" ? { role: "assistant", text: content.trim() } : null;
    },
    // Its folder and title are kept beside the transcripts, not in them.
    cwd: () => "",
    title: () => "",
  },
  codex: {
    turn(record) {
      const payload = object(record["payload"]);
      const role = payload["role"];
      if (payload["type"] !== "message" || (role !== "user" && role !== "assistant")) return null;
      const text = textOf(payload["content"]).trim();
      // Its own context comes in the user's role, in tags.
      return { role, text: text.startsWith("<") ? "" : text };
    },
    cwd: (record) => string(object(record["payload"])["cwd"]),
    title: () => "",
  },
};

// A transcript quotes files and shells, so copies are held to a stricter rule than what agents read
// while they work, where hiding a value could make them write the file back without it.
const quoted = [
  // The password in a connection string.
  /(?<=\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@]{0,100}:)[^\s/@]{3,200}(?=@)/g,
  // A value given to a name that says it is secret, as in .env files and AWS credentials.
  /(?<=\b[A-Za-z0-9_]{0,60}(?:SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|APIKEY|ACCESS_KEY|secret_access_key)[A-Za-z0-9_]{0,20}[ \t]{0,4}=[ \t]{0,4}["']?)[A-Za-z0-9/+_.~=-]{8,}/g,
];
export const scrub = (text: string) => quoted.reduce((result, pattern) => result.replace(pattern, "[redacted]"), redact(text));

const titleOf = (text: string) => scrub(text).split("\n")[0]!.slice(0, 80);

/**
 * Whether a file is where it says it is: no link on the way below the tool's folder, and not one that
 * may not be read. The folder itself may be a link, such as one into a dotfiles repository.
 */
async function genuine(root: string, file: string): Promise<boolean> {
  const real = await realpath(file);
  return real === path.join(await realpath(root), path.relative(root, file)) && !isNeverRead(real);
}

/** Regular files below a folder. Links inside it are not listed. */
async function filesIn(folder: string, depth: number): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const entry of entries) {
    const full = path.join(folder, entry.name);
    if (isNeverRead(full)) continue;
    if (entry.isFile()) found.push(full);
    else if (entry.isDirectory() && depth > 1) found.push(...(await filesIn(full, depth - 1)));
  }
  return found;
}

const isFolder = (folder: string) =>
  stat(folder).then(
    (found) => found.isDirectory(),
    () => false,
  );

type Source = { file: string; kind: ItemKind; title?: string; cwd?: string };

/** Antigravity's index of its conversations: a title and the workspace of each. */
function antigravitySummaries(root: string, problems: string[]): Map<string, { title: string; cwd: string }> {
  const file = path.join(root, "conversation_summaries.db");
  const found = new Map<string, { title: string; cwd: string }>();
  let database: DatabaseSync;
  try {
    // Read as it is on disk, so that nothing is written beside a running tool's database.
    database = new DatabaseSync(`${pathToFileURL(file).href}?immutable=1`, { readOnly: true });
  } catch {
    return found;
  }
  try {
    for (const row of database.prepare("SELECT conversation_id, title, workspace_uris FROM conversation_summaries").all()) {
      const uri = /file:\/\/[^\s"',\]]+/.exec(string(row["workspace_uris"]))?.[0];
      let cwd = "";
      try {
        if (uri) cwd = fileURLToPath(uri);
      } catch {
        // One address that cannot be read leaves only that conversation without a folder.
      }
      found.set(string(row["conversation_id"]), { title: string(row["title"]), cwd });
    }
  } catch {
    problems.push("Antigravity's list of conversations is in a form Tandem does not know, so projects are not matched.");
  } finally {
    database.close();
  }
  return found;
}

async function sourcesOf(tool: Tool, root: string, problems: string[]): Promise<Source[]> {
  if (tool === "claude-code") {
    const sessions = (await filesIn(path.join(root, "projects"), 2)).filter((file) => file.endsWith(".jsonl"));
    const plans = (await filesIn(path.join(root, "plans"), 1)).filter((file) => file.endsWith(".md"));
    return [...sessions.map((file): Source => ({ file, kind: "session" })), ...plans.map((file): Source => ({ file, kind: "plan" }))];
  }
  if (tool === "codex") {
    return (await filesIn(path.join(root, "sessions"), 4)).filter((file) => file.endsWith(".jsonl")).map((file) => ({ file, kind: "session" }));
  }
  const summaries = antigravitySummaries(root, problems);
  const sources: Source[] = [];
  const brain = path.join(root, "brain");
  for (const entry of await readdir(brain, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const conversation = path.join(brain, entry.name);
    const known = summaries.get(entry.name);
    const about = { title: known?.title ?? "", cwd: known?.cwd ?? "" };
    for (const file of await filesIn(path.join(conversation, ".system_generated", "logs"), 1)) {
      if (path.basename(file) === "transcript.jsonl") sources.push({ file, kind: "session", ...about });
    }
    for (const file of await filesIn(conversation, 1)) {
      if (file.endsWith(".md")) sources.push({ file, kind: "artifact", cwd: about.cwd });
    }
  }
  return sources;
}

/** What a source is, from its head; nothing when there is nothing in it to bring over. */
async function itemOf(tool: Tool, root: string, source: Source, problems: string[]): Promise<Item | null> {
  if (!(await genuine(root, source.file))) return null;
  const info = await stat(source.file);
  if (info.size > maxSourceBytes) {
    problems.push(`${source.file} is too large to read.`);
    return null;
  }
  let title = source.title ?? "";
  let cwd = source.cwd ?? "";
  if (source.file.endsWith(".jsonl")) {
    const format = formats[tool];
    let first = "";
    let known = false;
    let said = false;
    for await (const { record, line } of records(source.file)) {
      const turn = format.turn(record);
      known ||= turn !== null;
      said ||= Boolean(turn?.text);
      if (turn?.role === "user") first ||= turn.text;
      cwd ||= format.cwd(record);
      title ||= format.title(record);
      if (line >= headLines && first) break;
    }
    if (!known && info.size) problems.push(`${source.file} is in a form Tandem does not know.`);
    if (!said) return null;
    title ||= first;
  }
  return {
    tool,
    kind: source.kind,
    root,
    path: source.file,
    title: titleOf(title) || path.basename(source.file),
    at: Math.round(info.mtimeMs),
    cwd: cwd || null,
    bytes: info.size,
  };
}

/** A dry run: what one tool has on this machine, or null when it is not installed. */
export async function scan(tool: Tool, roots: Roots): Promise<Scan | null> {
  const present: string[] = [];
  for (const root of roots[tool]) if (await isFolder(root)) present.push(root);
  if (!present.length) return null;
  const items: Item[] = [];
  const problems: string[] = [];
  for (const root of present) {
    for (const source of await sourcesOf(tool, root, problems)) {
      try {
        const item = await itemOf(tool, root, source, problems);
        if (item) items.push(item);
      } catch (error) {
        problems.push(`${source.file} could not be read: ${(error as Error).message}`);
      }
    }
  }
  return { tool, root: present[0]!, items, problems };
}

export type Read = {
  /** The conversation or document as Markdown, with secrets taken out. */
  text: string;
  messages: number;
  /** The lines of the source where a secret was left out. */
  secrets: number[];
};

export async function read(item: Item): Promise<Read> {
  // Checked again: what was listed may have been swapped for a link since.
  if (isNeverRead(item.path) || !(await genuine(item.root, item.path))) throw new Error(`${item.path} may not be read`);
  const secrets: number[] = [];
  const clean = (text: string, line: number) => {
    const result = scrub(text);
    if (result !== text) secrets.push(line);
    return result;
  };
  if (!item.path.endsWith(".jsonl")) {
    // Only the part that can be kept is loaded.
    const head = await textFrom(createReadStream(item.path, { end: maxTextChars * 4 }));
    const lines = head.slice(0, maxTextChars).split("\n");
    // Checked as one text, since a private key spans lines.
    const text = scrub(lines.join("\n"));
    lines.forEach((line, index) => void clean(line, index + 1));
    return { text, messages: 0, secrets };
  }
  const parts: string[] = [];
  let size = 0;
  let messages = 0;
  for await (const { record, line } of records(item.path)) {
    const turn = formats[item.tool].turn(record);
    if (!turn?.text) continue;
    messages++;
    if (size >= maxTextChars) continue;
    const part = `## ${turn.role === "user" ? "You" : toolNames[item.tool]}\n\n${clean(turn.text, line)}\n`;
    size += part.length;
    parts.push(part);
  }
  if (size >= maxTextChars) parts.push("(The rest is left out: the conversation is very long.)\n");
  return { text: parts.join("\n"), messages, secrets };
}
