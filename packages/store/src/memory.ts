import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** What a project remembers: one Markdown file per entry, which you can also edit by hand. */
export const memoryKinds = ["decision", "fact", "preference"] as const;
export type MemoryKind = (typeof memoryKinds)[number];
export type Memory = { id: string; kind: MemoryKind; source: string; at: number; text: string };

/** Entries go into every prompt, so each one stays short. */
export const maxMemoryText = 1000;
const maxFileBytes = 16 * 1024;

export const memoryFolder = (root: string, project: string) => path.join(root, "projects", project, "memory");

// An id is a file name inside the folder: never a path, never a hidden file.
const validId = (id: string) => /^[^./\\\0][^/\\\0]{0,100}$/.test(id);

function parse(id: string, content: string, modified: number): Memory {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(content);
  const fields = new Map<string, string>();
  for (const line of match?.[1]!.split(/\r?\n/) ?? []) {
    const [key, ...rest] = line.split(":");
    const raw = rest.join(":").trim();
    let value = raw;
    try {
      value = String(JSON.parse(raw));
    } catch {
      // Written by hand without quotes.
    }
    fields.set(key!.trim(), value);
  }
  const kind = memoryKinds.find((known) => known === fields.get("kind")?.toLowerCase()) ?? "fact";
  const at = Date.parse(fields.get("at") ?? "");
  return { id, kind, source: fields.get("source") ?? "", at: Number.isNaN(at) ? modified : at, text: (match?.[2] ?? content).trim() };
}

function read(folder: string, id: string): Memory | null {
  if (!validId(id)) return null;
  const file = path.join(folder, `${id}.md`);
  // Only plain files: a link could put any file on this Mac into a prompt.
  const stats = lstatSync(file, { throwIfNoEntry: false });
  if (!stats?.isFile() || stats.size > maxFileBytes) return null;
  return parse(id, readFileSync(file, "utf8"), stats.mtimeMs);
}

function names(folder: string): string[] {
  try {
    return readdirSync(folder).filter((name) => name.endsWith(".md"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Newest first. */
export function listMemory(root: string, project: string): Memory[] {
  const folder = memoryFolder(root, project);
  return names(folder)
    .flatMap((name) => read(folder, name.slice(0, -3)) ?? [])
    .filter((entry) => entry.text !== "")
    .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
}

const format = ({ kind, source, at, text }: Omit<Memory, "id">) =>
  `---\nkind: ${JSON.stringify(kind)}\nsource: ${JSON.stringify(source)}\nat: ${JSON.stringify(new Date(at).toISOString())}\n---\n${text}\n`;

function checked(text: string): string {
  const trimmed = text.trim();
  if (trimmed === "") throw new Error("a memory needs some text");
  if (trimmed.length > maxMemoryText) throw new Error(`a memory is at most ${maxMemoryText} characters`);
  return trimmed;
}

export function addMemory(root: string, project: string, entry: { kind: MemoryKind; source: string; text: string }): Memory {
  const folder = memoryFolder(root, project);
  mkdirSync(folder, { recursive: true });
  const memory = { ...entry, at: Date.now(), text: checked(entry.text) };
  let next = Math.max(0, ...names(folder).map((name) => Number.parseInt(name, 10) || 0)) + 1;
  for (;;) {
    const id = String(next++).padStart(4, "0");
    try {
      writeFileSync(path.join(folder, `${id}.md`), format(memory), { flag: "wx" });
      return { id, ...memory };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

/** Changes the text of one entry. False when there is no such entry. */
export function editMemory(root: string, project: string, id: string, text: string): boolean {
  const folder = memoryFolder(root, project);
  const entry = read(folder, id);
  if (!entry) return false;
  const temporary = path.join(folder, `.${randomUUID()}.tmp`);
  writeFileSync(temporary, format({ ...entry, text: checked(text) }), { flag: "wx" });
  renameSync(temporary, path.join(folder, `${id}.md`));
  return true;
}

/** Takes an entry out of memory. The file is moved to `.removed`, not destroyed. */
export function removeMemory(root: string, project: string, id: string): boolean {
  const folder = memoryFolder(root, project);
  if (!read(folder, id)) return false;
  mkdirSync(path.join(folder, ".removed"), { recursive: true });
  renameSync(path.join(folder, `${id}.md`), path.join(folder, ".removed", `${id}-${Date.now()}.md`));
  return true;
}
