import { mkdirSync } from "node:fs";

/** Makes sure Tandem's own folder is there. Its folders inside appear when they are first needed. */
export function ensureStorage(root: string): string {
  mkdirSync(root, { recursive: true });
  return root;
}
