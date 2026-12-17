import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";

const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

/**
 * The real location of a path, with symlinks resolved, also when the leaf does not exist yet.
 * Callers must do their I/O on the returned path, not on the input.
 */
export function canonicalPath(input: string): string {
  const absolute = path.resolve(input);
  try {
    return realpathSync.native(absolute);
  } catch (error) {
    if (code(error) !== "ENOENT") throw error;
  }
  // A dangling link would be followed on write, to a place we have not checked.
  if (lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`dangling symlink: ${input}`);
  }
  return path.join(canonicalPath(path.dirname(absolute)), path.basename(absolute));
}

/** True when `target` is `root` or lives under it. Both must already be canonical. */
export function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}
