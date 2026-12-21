import { mkdirSync, readdirSync } from "node:fs";
import path from "node:path";

export const storageDirectories = ["projects", "memory", "artifacts", "threads", "logs", ".worktrees"] as const;

/** Everything Tandem itself puts in the storage folder. */
const ownEntries: readonly string[] = [...storageDirectories, "attachments", ".DS_Store"];

/** Makes sure the storage folder is there. Tandem's own folders inside it appear when they are first needed, so a folder the user already has is not filled with empty ones. */
export function ensureStorage(root: string): string {
  mkdirSync(root, { recursive: true });
  return root;
}

/** What is in the storage folder that Tandem did not put there: the user's own files and folders. */
export function foreignEntries(root: string): string[] {
  try {
    return readdirSync(root).filter((name) => !ownEntries.includes(name));
  } catch {
    return [];
  }
}
