import { type FixEvent, type FixState, fixesFor, fixRecords, fixStanding, maxAttempts, openComments, parsePrs, parseTriage, plain, type PrFacts, whyNotFixed, type WatchEvent } from "@tandem/core";
import { execFile } from "node:child_process";
import { findProgram } from "@tandem/agent";
import type { Project, Store } from "@tandem/store";
import { redact, type Worktree } from "@tandem/tools";

/** What `gh pr list` is asked for. Fixed: nothing from outside decides it. */
const fields = "number,title,url,author,headRefName,headRefOid,baseRefName,isCrossRepository,headRepository,headRepositoryOwner,mergeable,statusCheckRollup";
const repoName = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const pollEvery = 10 * 60_000;

/** Runs `gh` with arguments Tandem wrote, with the user's own sign-in. Its first line of complaint is all that is kept. */
export const runGh = (args: string[], cwd: string, signal: AbortSignal, program: string | null = findProgram("gh")) =>
  new Promise<string>((resolve, reject) => {
    if (!program) return reject(new Error("the GitHub CLI (gh) is not installed or not signed in"));
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
    execFile(program, args, { cwd, env, signal, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => (error ? reject(new Error(redact(stderr.trim().split("\n")[0] || error.message))) : resolve(stdout)));
  });

type Options = {
  store: Store;
  clock: () => number;
  /** `gh` with an argument vector Tandem wrote, run in a project's folder. It only reads. */
  gh(args: string[], cwd: string, signal: AbortSignal): Promise<string>;
  /** Git without hooks or anything the repository configures to run. */
  git(cwd: string, ...args: string[]): Promise<string>;
  /** `owner/name` of the repository a folder was cloned from. */
  repoOf(folder: string): string | undefined;
  /** Sorts events into labels. It has no tools; what it answers is checked before it counts. */
  triage(events: WatchEvent[], signal: AbortSignal): Promise<string>;
  /** Runs the fix as one thread of the project's bot chat, started at `base`, and checks its goal. Resolves when both have ended. */
  fix(input: { sessionId: string; event: FixEvent; pr: PrFacts; base: string }): Promise<{ met: boolean; note: string }>;
  /** Asks the user in the bot's chat and waits; "deny" when it cannot be asked. */
  ask(sessionId: string, request: { tool: string; path: string; reason: string; preview: string }): Promise<"once" | "deny">;
  /** Tells the user in Needs you, once. */
  tell(project: Project, key: string, title: string, url: string | null, ref: string): void;
  busy(sessionId: string): boolean;
  /** A folder that does not exist yet, for a checkout that lasts a moment. */
  scratch(): string;
};

/**
 * Fixes the user's own pull requests: a failing check, a review comment, a merge conflict. It looks while Tandem is open, one
 * project at a time. What a log or a comment says is only ever shown and sorted; what may be fixed is decided here from fields;
 * the thread that fixes cannot push; and the push is Tandem's, after the user has seen the exact commits and said yes.
 */
export function createAutofix({ store, clock, gh, git, repoOf, triage, fix, ask, tell, busy, scratch }: Options) {
  const controller = new AbortController();
  const looked = new Map<string, number>();
  const errors = new Map<string, string>();
  let user: string | undefined;
  let current: Promise<void> | undefined;

  const note = (sessionId: string, event: FixEvent, state: FixState, text: string, commits: string[] = []) =>
    store.addEvent(sessionId, null, { type: "autofix", key: event.key, pr: event.pr, kind: event.kind, title: event.title, state, note: redact(text).slice(0, 400), commits });

  async function handle(project: Project, folder: string, sessionId: string, pr: PrFacts, event: FixEvent): Promise<void> {
    const standing = fixStanding(fixRecords(store.events(sessionId)), event.key);
    if (standing.over) return;
    if (standing.attempts >= maxAttempts) {
      const tried = fixRecords(store.events(sessionId)).filter((record) => record.key === event.key).map((record) => `- ${record.note}`).join("\n");
      note(sessionId, event, "stuck", `Two attempts did not fix it:\n${tried}`);
      tell(project, event.key, `PR #${pr.number}: two attempts did not fix this, it is yours now`, pr.url, `#${pr.number}`);
      return;
    }
    // The commit the fix starts from, fetched by Tandem: the branch is what the pull request says it is, or nothing happens.
    const head = await fetched(folder, pr);
    if (head !== pr.headSha) return;
    // A merge conflict is made into a commit the thread can resolve: the base merged in, markers and all. GitHub's word that
    // there is a conflict can be stale: when there is none, nothing is noted, so a later look is free to find one.
    const base = event.kind === "conflict" ? await conflicted(folder, pr) : pr.headSha;
    if (base === null) return;
    // A sorter with no tools reads the untrusted text; only its label counts, and only `act` goes on.
    const asked: WatchEvent = { id: event.key, title: plain(`${event.title}: ${event.detail}`, 300), url: null, ref: `#${pr.number}` };
    const label = parseTriage(await triage([asked], controller.signal), [asked]).get(event.key)!;
    if (label !== "act") return void note(sessionId, event, "skipped", `Sorted as ${label}, so it was left alone`);
    const before = store.threads(sessionId).length;
    let met: boolean;
    let said: string;
    try {
      ({ met, note: said } = await fix({ sessionId, event, pr, base }));
    } catch (error) {
      // A chat that is busy, a model that is down: the attempt counts, and the look goes on to the next thing.
      return void note(sessionId, event, "failed", `The fix could not run: ${(error as Error).message}`);
    }
    // The thread that edited: a Verifier started in the same turn has no checkout of its own.
    const thread = store.threads(sessionId).slice(before).findLast((each) => store.worktree(each.id) !== undefined);
    const worktree = thread && thread.status === "completed" ? store.worktree(thread.id)?.worktree : undefined;
    if (!worktree) return void note(sessionId, event, "failed", thread ? `The fix thread ended as ${thread.status}` : "The fix thread did not start");
    const commits = await ahead(worktree, pr.headSha);
    if (commits.length === 0) return void note(sessionId, event, "unmet", "The fix changed nothing");
    if (!met) return void note(sessionId, event, "unmet", `The goal was not met: ${said}`, commits);
    // A claim is a model's word: markers left in the files are not a resolved conflict, whatever it said.
    if (event.kind === "conflict" && (await git(worktree.path, `--git-dir=${worktree.admin}`, `--work-tree=${worktree.path}`, "grep", "-q", "-E", "^(<{7}|>{7}) ").then(() => true, () => false))) {
      return void note(sessionId, event, "unmet", "Conflict markers are still in the files", commits);
    }
    await push(sessionId, folder, pr, event, worktree, commits);
  }

  /** The commit the pull request's branch is on now, fetched into the user's repository. */
  async function fetched(folder: string, pr: PrFacts): Promise<string> {
    await git(folder, "fetch", "--no-tags", "origin", `refs/heads/${pr.headRef}`);
    return git(folder, "rev-parse", "FETCH_HEAD");
  }
  /** The pull request's head with its base branch merged in and the conflicts left in the files, or null when the merge is clean. */
  async function conflicted(folder: string, pr: PrFacts): Promise<string | null> {
    await git(folder, "fetch", "--no-tags", "origin", `refs/heads/${pr.baseRef}`);
    const base = await git(folder, "rev-parse", "FETCH_HEAD");
    const at = scratch();
    await git(folder, "worktree", "add", "--detach", at, pr.headSha);
    try {
      const clean = await git(at, "merge", "--no-commit", "--no-ff", base).then(() => true, () => false);
      if (clean) return null;
      await git(at, "add", "--all");
      await git(at, "-c", "commit.gpgsign=false", "-c", "user.name=Tandem Bot", "-c", "user.email=tandem-bot@users.noreply.github.com", "commit", "--quiet", "-m", `Merge ${pr.baseRef} (conflicts to resolve)`);
      return await git(at, "rev-parse", "HEAD");
    } finally {
      // shortcut: a checkout that cannot be removed fails the look and is reported; prune it by hand with `git worktree prune`.
      await git(folder, "worktree", "remove", "--force", at);
    }
  }
  const ahead = async (worktree: Worktree, base: string): Promise<string[]> =>
    (await git(worktree.repo, "log", "--format=%h %s", `${base}..refs/heads/${worktree.branch}`)).split("\n").filter(Boolean).map((line) => redact(line).slice(0, 120));

  async function push(sessionId: string, folder: string, pr: PrFacts, event: FixEvent, worktree: Worktree, commits: string[]): Promise<void> {
    const many = commits.length === 1 ? "1 commit" : `${commits.length} commits`;
    // What the branch will hold that it does not now, as git counts it: the user sees the files, not only what the model called its commits.
    const stat = await git(worktree.repo, "diff", "--stat", pr.headSha, `refs/heads/${worktree.branch}`);
    const answer = await ask(sessionId, { tool: "git push", path: pr.headRef, reason: `Push ${many} to ${pr.headRef}? PR #${pr.number} is yours.`, preview: `${commits.join("\n")}\n\n${stat}` });
    if (answer !== "once") return void note(sessionId, event, "declined", "You did not want it pushed", commits);
    // Someone may have pushed while it waited: a push is only ever on top of what is there.
    // The fix starts at the pull request's head, so while the head is still that commit the push is on top of it.
    const moved = await fetched(folder, pr).then((head) => head !== pr.headSha, () => true);
    if (moved) return void note(sessionId, event, "failed", `${pr.headRef} moved while this waited; the fix is on ${worktree.branch}`, commits);
    try {
      // A normal push to the pull request's own branch: never forced, and its own checks run again because of it.
      await git(folder, "push", "origin", `refs/heads/${worktree.branch}:refs/heads/${pr.headRef}`);
      note(sessionId, event, "pushed", `Pushed ${many} to ${pr.headRef}`, commits);
    } catch (error) {
      note(sessionId, event, "failed", `The push did not go through: ${String((error as { stderr: string }).stderr).trim()}`, commits);
    }
  }

  async function look(project: Project): Promise<void> {
    const folder = project.folders[0];
    if (!folder || folder.access !== "rw" || !folder.trusted) throw new Error("PR autofix needs the project's folder to be trusted and writable");
    const repo = repoOf(folder.path);
    if (!repo || !repoName.test(repo)) throw new Error("this folder was not cloned from a GitHub repository");
    user ??= (await gh(["api", "user", "--jq", ".login"], folder.path, controller.signal)).trim();
    const sessionId = store.botSession(project.id).id;
    const prs = parsePrs(await gh(["pr", "list", "-R", repo, "--author", "@me", "--state", "open", "--limit", "20", "--json", fields], folder.path, controller.signal));
    for (const pr of prs) {
      // Fields decide, not a sorter: forks, other people's pull requests and other repositories are not touched.
      if (whyNotFixed(pr, user, repo) !== null) continue;
      const comments = openComments(await gh(["api", `repos/${repo}/pulls/${pr.number}/comments?per_page=50`], folder.path, controller.signal), user);
      for (const event of fixesFor(pr, comments)) {
        // shortcut: a chat that became busy mid-look fails the fix turn, which the look reports and tries again in ten minutes; check busy here if that proves noisy.
        await handle(project, folder.path, sessionId, pr, event);
      }
    }
  }

  function begin(project: Project): void {
    looked.set(project.id, clock());
    current = look(project).then(
      () => void errors.delete(project.id),
      (cause: Error) => void errors.set(project.id, plain(redact(cause.message), 200)),
    ).finally(() => void (current = undefined));
  }

  return {
    /** Looks at the next project that is due. One at a time: a fix is a lot of work and it asks the user. */
    tick(): void {
      if (current || controller.signal.aborted) return;
      const now = clock();
      const due = store.projects().find((project) => store.projectSettings(project.id).autofix === true && now - (looked.get(project.id) ?? 0) >= pollEvery && !busy(store.botSession(project.id).id));
      if (due) begin(due);
    },
    /** Why the last look at a project failed, if it did. */
    error: (projectId: string): string | null => errors.get(projectId) ?? null,
    stop: () => controller.abort(),
    settled: async () => void (await current),
  };
}
