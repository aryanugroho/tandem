import { mkdirSync } from "node:fs";
import path from "node:path";

export const storageDirectories = ["projects", "memory", "artifacts", "threads", "logs", ".worktrees"] as const;

/** Creates the Tandem storage folder. Existing files are left alone. */
export function ensureStorage(root: string): string {
  for (const directory of storageDirectories) mkdirSync(path.join(root, directory), { recursive: true });
  return root;
}
