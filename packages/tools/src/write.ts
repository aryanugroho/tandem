import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Tool } from "@tandem/core";
import { maxFileBytes, object, readText, stringInput } from "./files.ts";
import { canonicalPath } from "./paths.ts";
import { decide, type Policy, type Role } from "./policy.ts";
import { redact } from "./redact.ts";

/** Something the user is asked to allow. `preview` is what will be written or run. */
export type ApprovalRequest = { tool: string; path: string; reason: string; preview: string };

/** One change to one file. `before` is null when the file did not exist. */
export type Change = { path: string; before: string | null; after: string };

export type WriteHooks = {
  /** Resolves false when the user says no. */
  approve(request: ApprovalRequest): Promise<boolean>;
  /**
   * Called before the file changes, so the old content is kept even if the process dies halfway.
   * The returned function is told whether the write happened.
   */
  record(change: Change): (written: boolean) => void;
};

const maxPreview = 2000;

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
      const request = { tool, path: file, reason: first.reason, preview: redact(preview).slice(0, maxPreview) };
      if (!(await hooks.approve(request))) throw new Error("the user did not allow this change");
      // The wait can be long; what was approved must still be where the write goes.
      if (check().path !== file) throw new Error("the path changed while waiting for approval");
    }
    const before = current(file);
    const after = next(before);
    if (Buffer.byteLength(after) > maxFileBytes) throw new Error("file is larger than 1 MB");
    const settle = hooks.record({ path: file, before, after: fingerprint(after) });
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

/**
 * Puts files back as they were before a set of changes. All or nothing: when any file was changed again
 * since, nothing is touched and those files are returned, so later work is never overwritten.
 */
export function undoChanges(changes: Change[]): { restored: string[]; conflicts: string[] } {
  const files = new Map<string, Change>();
  for (const change of changes) {
    const known = files.get(change.path);
    files.set(change.path, known ? { ...known, after: change.after } : change);
  }
  const unchanged = ({ path: file, after }: Change) => {
    try {
      // A link swapped in would point the restore somewhere else.
      const content = canonicalPath(file) === file ? current(file) : null;
      return content !== null && fingerprint(content) === after;
    } catch {
      return false;
    }
  };
  const conflicts = [...files.values()].filter((change) => !unchanged(change)).map((change) => change.path);
  if (conflicts.length) return { restored: [], conflicts };
  for (const { path: file, before } of files.values()) {
    // Undoing a file that did not exist removes it; its content was checked to be what Tandem wrote.
    if (before === null) rmSync(file);
    else replace(file, before);
  }
  return { restored: [...files.keys()], conflicts };
}
