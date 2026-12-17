import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { canonicalPath } from "./paths.ts";

/** A thread's own checkout. `common` and `admin` are where git keeps its data for it. */
export type Worktree = { repo: string; path: string; branch: string; commit: string; common: string; admin: string };

const run = promisify(execFile);
// The daemon runs git outside any sandbox, so nothing a repository configures may run a program here.
const inert = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

async function git(cwd: string, ...args: string[]): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const { stdout } = await run("git", [...inert, ...args], { cwd, env, timeout: 60_000 });
  return stdout.trim();
}

/** A new branch and checkout from the repository's last commit, or why the thread has to work in place. */
export async function addWorktree(repo: string, parent: string, slug: string): Promise<Worktree | { reason: string }> {
  const probe = (...args: string[]) => git(repo, ...args).catch(() => null);
  const top = await probe("rev-parse", "--show-toplevel");
  if (top === null) return { reason: "not a git repository" };
  if (canonicalPath(top) !== canonicalPath(repo)) return { reason: "the project folder is not the top of its repository" };
  const commit = await probe("rev-parse", "--short", "HEAD");
  if (commit === null) return { reason: "the repository has no commits yet" };
  if ((await probe("symbolic-ref", "-q", "HEAD")) === null) return { reason: "the repository is not on a branch" };
  const branch = `tandem/${slug}`;
  const directory = path.join(parent, slug);
  mkdirSync(parent, { recursive: true });
  try {
    await git(repo, "worktree", "add", "-b", branch, directory, "HEAD");
  } catch (error) {
    return { reason: (error as { stderr: string }).stderr.trim().split("\n").at(-1)! };
  }
  const where = async (flag: string) => canonicalPath(await git(directory, "rev-parse", "--path-format=absolute", flag));
  return {
    repo: canonicalPath(repo),
    path: canonicalPath(directory),
    branch,
    commit,
    common: await where("--git-common-dir"),
    admin: await where("--git-dir"),
  };
}

/**
 * Takes a thread's checkout away. Git refuses while it holds uncommitted work, and the branch is only
 * deleted once it is merged: nothing is forced.
 */
export async function removeWorktree(worktree: Pick<Worktree, "repo" | "path" | "branch">): Promise<{ branchKept: boolean }> {
  const refused = (error: unknown) => new Error((error as { stderr: string }).stderr.trim().replace(/^(fatal|error): /, ""));
  await git(worktree.repo, "worktree", "remove", worktree.path).catch((error) => {
    throw refused(error);
  });
  const deleted = await git(worktree.repo, "branch", "-d", worktree.branch).then(
    () => true,
    () => false,
  );
  return { branchKept: !deleted };
}
