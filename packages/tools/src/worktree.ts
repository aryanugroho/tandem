import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync, rmSync, statfsSync, statSync, symlinkSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { canonicalPath, isInside } from "./paths.ts";
import { redact } from "./redact.ts";

/** A thread's own checkout. `common` and `admin` are where git keeps its data for it. */
export type Worktree = { repo: string; path: string; branch: string; commit: string; common: string; admin: string };

const run = promisify(execFile);
// The daemon runs git outside any sandbox, so nothing a repository configures may run a program here.
const inert = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const { stdout } = await run("git", [...inert, ...args], { cwd, env, timeout: 60_000, maxBuffer: 32 * 1024 * 1024 });
  return stdout.trim();
}

/** Where a link leads; for one that leads nowhere, where it says it does. */
function leadsTo(link: string): string {
  try {
    return realpathSync.native(link);
  } catch {
    return path.resolve(path.dirname(link), readlinkSync(link));
  }
}

/**
 * Puts the main checkout's installed packages in a new worktree, as APFS clones: quick, no extra space, and a write there
 * does not reach the original. Only folders git ignores in both, so committing the worktree cannot pick them up.
 * Returns why some could not be put there.
 * shortcut: node_modules only; a Python venv names the main checkout inside its files, so it needs its own setup.
 */
async function cloneDependencies(repo: string, tree: string): Promise<string | undefined> {
  const listed = await git(repo, "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory");
  const failed: string[] = [];
  for (const name of listed.split("\0").filter((entry) => /(^|\/)node_modules\/$/.test(entry))) {
    const from = path.join(repo, name.slice(0, -1));
    const to = path.join(tree, name.slice(0, -1));
    const parent = path.dirname(to);
    // Left out: a package this commit does not have, a folder it made a link out of the worktree, or one it tracks.
    if (!existsSync(parent) || !isInside(tree, canonicalPath(parent)) || lstatSync(to, { throwIfNoEntry: false })) continue;
    if (!(await git(tree, "check-ignore", "-q", name).then(() => true, () => false))) continue;
    // "cp -c" copies byte by byte where it cannot clone: across volumes, or off APFS (the system volume's type).
    if (statSync(from).dev !== statSync(parent).dev || statfsSync(from).type !== statfsSync("/").type) {
      return "they are not on the same APFS volume as the worktree";
    }
    try {
      await run("/bin/cp", ["-cRP", from, to], { timeout: 300_000 });
      // A link into the main checkout would let the thread run, or write, what is there.
      const { stdout } = await run("/usr/bin/find", [to, "-type", "l", "-print0"], { maxBuffer: 32 * 1024 * 1024 });
      for (const link of stdout.split("\0").filter(Boolean)) {
        const target = leadsTo(link);
        if (!isInside(repo, target) || isInside(tree, target)) continue;
        rmSync(link);
        symlinkSync(path.relative(path.dirname(link), path.join(tree, path.relative(repo, target))), link);
      }
    } catch (error) {
      // Half a folder is worse than none.
      rmSync(to, { recursive: true, force: true });
      failed.push(`${name} (${(error as Error).message.trim().split("\n").at(-1)})`);
    }
  }
  return failed.length ? failed.join(", ") : undefined;
}

/**
 * A new branch and checkout from the repository's last commit, or why the thread has to work in place.
 * `from` starts it on an earlier thread's branch instead, if that is still there; `at`, a commit that is already in the
 * repository, starts it there (and says so when it is not).
 */
export async function addWorktree(repo: string, parent: string, slug: string, from?: string, prefix = "tandem/", at?: string): Promise<(Worktree & { missing?: string }) | { reason: string }> {
  const probe = (...args: string[]) => git(repo, ...args).catch(() => null);
  const top = await probe("rev-parse", "--show-toplevel");
  if (top === null) return { reason: "not a git repository" };
  if (canonicalPath(top) !== canonicalPath(repo)) return { reason: "the project folder is not the top of its repository" };
  const kept = from === undefined ? null : await probe("rev-parse", "--verify", "-q", `refs/heads/${from}`);
  if (at !== undefined && (!/^[0-9a-f]{40}$/.test(at) || (await probe("rev-parse", "--verify", "-q", `${at}^{commit}`)) === null)) return { reason: "the commit to start from is not in the repository" };
  const base = at ?? (kept === null ? "HEAD" : `refs/heads/${from}`);
  const commit = await probe("rev-parse", "--short", base);
  if (commit === null) return { reason: "the repository has no commits yet" };
  if ((await probe("symbolic-ref", "-q", "HEAD")) === null) return { reason: "the repository is not on a branch" };
  // Where git reads its config from, filters included. A repository that points it elsewhere is not
  // checked out; a linked worktree (".git" is a file) may, to the ".git" of its main checkout.
  const own = path.join(canonicalPath(repo), ".git");
  const common = canonicalPath(await git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir"));
  if (common !== own && (statSync(own).isDirectory() || path.basename(common) !== ".git")) {
    return { reason: "the repository keeps its git data somewhere unusual" };
  }
  const branch = `${prefix}${slug}`;
  const directory = path.join(parent, slug);
  mkdirSync(parent, { recursive: true });
  try {
    await git(repo, "worktree", "add", "-b", branch, directory, base);
  } catch (error) {
    return { reason: (error as { stderr: string }).stderr.trim().split("\n").at(-1)! };
  }
  const where = async (flag: string) => canonicalPath(await git(directory, "rev-parse", "--path-format=absolute", flag));
  // A thread can still work without them, so this never stops it.
  const missing = await cloneDependencies(canonicalPath(repo), canonicalPath(directory)).catch((error: Error) => error.message);
  return {
    ...(missing ? { missing } : {}),
    repo: canonicalPath(repo),
    path: canonicalPath(directory),
    branch,
    commit,
    common: await where("--git-common-dir"),
    admin: await where("--git-dir"),
  };
}

/**
 * Commits what a thread left in its checkout onto its branch, with the user's git identity. The thread
 * cannot do it itself: that needs git data it may not write. Returns null when there is nothing new.
 */
export async function commitWorktree({ path: tree, admin, branch }: Worktree, message: string): Promise<string | null> {
  // The checkout's own ".git" file is not trusted to say where the repository is.
  const at = (...args: string[]) => git(tree, `--git-dir=${admin}`, `--work-tree=${tree}`, ...args);
  // The branch comes from git's own record. If something moved it, committing would write elsewhere.
  if ((await at("symbolic-ref", "-q", "HEAD").catch(() => "")) !== `refs/heads/${branch}`) {
    throw Object.assign(new Error("not on its branch"), { stderr: `the checkout is no longer on ${branch}` });
  }
  await at("add", "--all");
  if ((await at("status", "--porcelain")) === "") return null;
  await at("-c", "commit.gpgsign=false", "commit", "--quiet", "-m", message);
  return at("rev-parse", "--short", "HEAD");
}

/** How big a thread's commit is, and the first lines it added. Undefined when git cannot say. */
export async function commitSummary({ repo, branch }: Pick<Worktree, "repo" | "branch">) {
  const show = (...args: string[]) => git(repo, "show", "--no-ext-diff", "--no-textconv", "--format=", ...args, `refs/heads/${branch}`);
  const read = await Promise.all([show("--numstat"), show("--unified=0")]).catch(() => undefined);
  if (!read) return undefined;
  const [stats, patch] = read;
  let [added, removed, files] = [0, 0, 0];
  for (const line of stats.split("\n")) {
    const [plus, minus] = line.split("\t");
    // A binary file has "-" for both.
    added += Number(plus) || 0;
    removed += Number(minus) || 0;
    files += 1;
  }
  const lines = patch.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));
  // Redacted before it is cut, or half a key would no longer look like one.
  return { added, removed, files, snippet: redact(lines.slice(0, 2).join("\n")).slice(0, 200) };
}

/** What a thread's commit changed, as a patch for a reader that never saw the work. Redacted, then cut. */
export async function commitPatch({ repo, branch }: Pick<Worktree, "repo" | "branch">, max = 30_000) {
  const patch = await git(repo, "show", "--no-ext-diff", "--no-textconv", "--format=", `refs/heads/${branch}`).catch(() => undefined);
  if (patch === undefined) return undefined;
  const clean = redact(patch);
  return clean.length > max ? `${clean.slice(0, max)}\n[the patch goes on; it was cut here]` : clean;
}

/**
 * Takes a thread's checkout away. Git refuses while it holds uncommitted work, and the branch is only
 * deleted once it is merged: nothing is forced.
 */
export async function removeWorktree(worktree: Pick<Worktree, "repo" | "path" | "branch">): Promise<{ branchKept: boolean }> {
  const refused = (error: unknown) => new Error((error as { stderr: string }).stderr.trim().replace(/^(fatal|error): /, ""));
  // A checkout deleted by hand only needs to be forgotten.
  const args = existsSync(worktree.path) ? ["worktree", "remove", worktree.path] : ["worktree", "prune"];
  await git(worktree.repo, ...args).catch((error) => {
    throw refused(error);
  });
  const deleted = await git(worktree.repo, "branch", "-d", worktree.branch).then(
    () => true,
    () => false,
  );
  return { branchKept: !deleted };
}
