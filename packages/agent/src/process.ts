import { type ChildProcess, execFileSync } from "node:child_process";

/** Everything started under `root`, even in a process group of its own. */
function descendants(root: number): number[] {
  let table = "";
  try {
    table = execFileSync("/bin/ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" });
  } catch {
    // The process group is still killed.
  }
  const rows = table.trim().split("\n").map((row) => row.trim().split(/\s+/).map(Number));
  const found = [root];
  for (const pid of found) found.push(...rows.filter(([, parent]) => parent === pid).map(([child]) => child!));
  return found.slice(1);
}

/**
 * Kills a detached child with its whole tree and group.
 * shortcut: a process whose parent already left escapes this, still sandboxed.
 */
export function killTree(child: ChildProcess): void {
  const tree = child.pid && child.exitCode === null ? [...descendants(child.pid), -child.pid] : child.pid ? [-child.pid] : [];
  for (const pid of tree) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

/** Characters that do not show can hide instructions from the user who reads a preview. */
export const visible = (text: string) => text.replace(/[^\P{C}\n\t]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);
