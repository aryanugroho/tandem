import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CheckpointFile, Tool, UndoMode } from "@tandem/core";
import { structuredPatch } from "diff";
import { maxFileBytes, object, readText, stringInput } from "./files.ts";
import { canonicalPath } from "./paths.ts";
import { decide, type Policy, type Role } from "./policy.ts";
import { redact } from "./redact.ts";

/** Something the user is asked to allow. `preview` is what will be written or run. */
/** `argv` is set only on a command the user may also allow for good. */
export type ApprovalRequest = { tool: string; path: string; reason: string; preview: string; argv?: string[] };

/** One change to one file. `before` is null when the file did not exist; `after` fingerprints `written`. */
export type Change = { path: string; before: string | null; after: string; written: string };

export type WriteHooks = {
  /** Resolves false when the user says no. */
  approve(request: ApprovalRequest): Promise<boolean>;
  /**
   * Called before the file changes, so the old content is kept even if the process dies halfway.
   * The returned function is told whether the write happened.
   */
  record(change: Change): (written: boolean) => void;
};

const maxPreview = 20_000;

export const fingerprint = (content: string): string => createHash("sha256").update(content).digest("hex");

/** The text now in a file, or null when there is none. Refuses what could not be put back exactly. */
function current(file: string): string | null {
  const stats = statSync(file, { throwIfNoEntry: false });
  if (!stats) return null;
  // A directory always has several links; only files are at issue.
  if (stats.isFile() && stats.nlink > 1) throw new Error("this file has other hard links, so it is not changed");
  const text = readText(file);
  // Reading as UTF-8 replaces bytes it cannot decode; writing that back would destroy them.
  if (text.includes("\0") || text.includes("\uFFFD")) throw new Error("not a text file");
  return text;
}

// A rename replaces whatever is at the path, so a link put there after the check is never followed.
function replace(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const mode = statSync(file, { throwIfNoEntry: false })?.mode ?? 0o644;
  const temporary = path.join(path.dirname(file), `.tandem-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, content, { flag: "wx", mode: mode & 0o777 });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Tools that change files. Each change is checked, approved when the policy says so, and checkpointed. */
export function writeTools(role: Role, policy: Policy, cwd: string, hooks: WriteHooks): Tool[] {
  async function change(tool: string, input: unknown, preview: string, next: (before: string | null) => string) {
    const requested = path.resolve(cwd, stringInput(input, "path"));
    const check = () => {
      const decision = decide(role, { type: "write", path: requested }, policy);
      if (decision.kind === "deny") throw new Error(decision.reason);
      return decision;
    };
    const first = check();
    const file = first.path!;
    if (first.kind === "ask") {
      const shown = redact(preview);
      // The user approves what they can read, so a longer change is refused, not cut off.
      if (shown.length > maxPreview) throw new Error(`too long to show for approval (${maxPreview} characters); change it in smaller pieces`);
      const request = { tool, path: file, reason: first.reason, preview: shown };
      if (!(await hooks.approve(request))) throw new Error("the user did not allow this change");
      // The wait can be long; what was approved must still be where the write goes.
      if (check().path !== file) throw new Error("the path changed while waiting for approval");
    }
    const before = current(file);
    const after = next(before);
    if (Buffer.byteLength(after) > maxFileBytes) throw new Error("file is larger than 1 MB");
    const settle = hooks.record({ path: file, before, after: fingerprint(after), written: after });
    try {
      replace(file, after);
    } catch (error) {
      // A checkpoint for a change that never happened would block undoing the others.
      settle(false);
      throw error;
    }
    settle(true);
    return `${before === null ? "created" : "changed"} ${file}`;
  }

  const text = (input: unknown, key: string): string => {
    const value = (input as Record<string, unknown> | null)?.[key];
    if (typeof value !== "string") throw new Error(`"${key}" must be a string`);
    return value;
  };

  return [
    {
      name: "write_file",
      description: "Create a file, or replace all of its content. Prefer edit_file for an existing file.",
      parameters: object({ path: "file path", content: "the whole new content" }),
      run: async (input) => {
        const content = text(input, "content");
        return change("write_file", input, content, (before) => {
          // The model only ever saw the redacted text, so rewriting the file would lose what was hidden.
          if (before !== null && redact(before) !== before) throw new Error("this file holds secrets; use edit_file");
          return content;
        });
      },
    },
    {
      name: "edit_file",
      description: "Replace one exact piece of text in a file. The old text must appear exactly once.",
      parameters: object({ path: "file path", old_text: "text to replace", new_text: "text to put there" }),
      run: async (input) => {
        const old = stringInput(input, "old_text");
        const replacement = text(input, "new_text");
        return change("edit_file", input, `- ${old}\n+ ${replacement}`, (before) => {
          if (before === null) throw new Error("no such file");
          const found = before.split(old).length - 1;
          if (found !== 1) throw new Error(`old_text appears ${found} times; it must appear exactly once`);
          return before.replace(old, () => replacement);
        });
      },
    },
  ];
}

/** A checkpoint's changes folded into one per file: the content before the first, and after the last. */
export function perFile<T extends Change>(changes: T[]): T[] {
  const files = new Map<string, T>();
  for (const change of changes) {
    const first = files.get(change.path);
    files.set(change.path, first ? { ...change, before: first.before } : change);
  }
  return [...files.values()];
}

/** What is in a file now. Undefined when it cannot be put back: a link was swapped in, or it is not text. */
function onDisk(file: string): string | null | undefined {
  try {
    return canonicalPath(file) === file ? current(file) : undefined;
  } catch {
    return undefined;
  }
}

const holds = (content: string | null | undefined, hash: string) => typeof content === "string" && fingerprint(content) === hash;

function put(file: string, content: string | null): void {
  if (content === null) rmSync(file, { force: true });
  else replace(file, content);
}

export type Undone = { restored: { path: string; replaced: string | null }[]; conflicts: string[] };

/** Puts files back as they were before a set of changes. */
export function undoChanges(changes: Change[], mode: UndoMode = "safe"): Undone {
  const files = perFile(changes).map((change) => ({ ...change, now: onDisk(change.path) }));
  const changed = files.filter((file) => !holds(file.now, file.after));
  // Even a discard never writes to a path that now leads somewhere else.
  const blocked = mode === "discard" ? changed.filter((file) => file.now === undefined) : changed;
  if (mode !== "keep" && blocked.length) return { restored: [], conflicts: blocked.map((file) => file.path) };
  const skipped = new Set(blocked.map((file) => file.path));
  const restored = files.filter((file) => !skipped.has(file.path));
  for (const { path: file, before } of restored) put(file, before);
  return {
    restored: restored.map((file) => ({ path: file.path, replaced: file.now as string | null })),
    conflicts: [...skipped],
  };
}

/** Puts undone files forward again, only where they are still as the undo left them. */
export function redoChanges(files: { path: string; before: string | null; replaced: string | null }[]): string[] {
  const conflicts = files.filter((file) => onDisk(file.path) !== file.before).map((file) => file.path);
  if (!conflicts.length) for (const { path: file, replaced } of files) put(file, replaced);
  return conflicts;
}

const maxDiffLines = 2000;

/** The diff of each file in a checkpoint, and whether it can still be undone as it is. */
export function describeChanges(changes: (Change & { undone: boolean })[]): CheckpointFile[] {
  return perFile(changes).map(({ path: file, before, after, written, undone }) => {
    const hunks = structuredPatch(file, file, before ?? "", written, "", "", { context: 3 }).hunks;
    const lines = hunks.flatMap((hunk) => hunk.lines);
    const changed = !undone && !holds(onDisk(file), after);
    let room = maxDiffLines;
    return {
      path: file,
      added: lines.filter((line) => line.startsWith("+")).length,
      removed: lines.filter((line) => line.startsWith("-")).length,
      created: before === null,
      undone,
      changedSince: changed ? (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) : null,
      hunks: hunks.map(({ oldStart, newStart, lines: all }) => {
        const shown = all.filter((line) => !line.startsWith("\\")).slice(0, room);
        room -= shown.length;
        return { oldStart, newStart, lines: shown.map((line) => redact(line)) };
      }),
    };
  });
}
