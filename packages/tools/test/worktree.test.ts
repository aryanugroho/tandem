import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { addWorktree, commandTool, commitPatch, commitSummary, commitWorktree, decide, type Policy, removeWorktree, sandboxProfile, type Worktree } from "../src/index.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-worktree-")));
const at = (...parts: string[]) => path.join(root, ...parts);
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: "pipe" });
function repository(name: string) {
  mkdirSync(at(name));
  git(at(name), "init", "-q", "-b", "main");
  writeFileSync(at(name, "a.txt"), "one");
  git(at(name), "add", "a.txt");
  git(at(name), "commit", "-qm", "one");
  return at(name);
}
const parent = at("Tandem", ".worktrees", "app");
const made = async (slug: string, repo: string) => (await addWorktree(repo, parent, slug)) as Worktree;
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("worktrees", () => {
  it("says why a thread has to work in place", async () => {
    const reason = async (folder: string) => ((await addWorktree(folder, parent, "x")) as { reason: string }).reason;
    mkdirSync(at("plain"));
    expect(await reason(at("plain"))).toBe("not a git repository");
    const repo = repository("reasons");
    mkdirSync(path.join(repo, "sub"));
    expect(await reason(path.join(repo, "sub"))).toContain("not the top");
    mkdirSync(at("empty"));
    git(at("empty"), "init", "-q");
    expect(await reason(at("empty"))).toContain("no commits");
    git(repo, "branch", "tandem/x");
    expect(await reason(repo)).toContain("tandem/x");
    git(repo, "checkout", "-q", "--detach");
    expect(await reason(repo)).toContain("not on a branch");
  });

  it("starts at a commit that is in the repository, and says so when it is not", async () => {
    const repo = repository("pinned");
    const first = git(repo, "rev-parse", "HEAD").trim();
    writeFileSync(path.join(repo, "a.txt"), "two");
    git(repo, "commit", "-aqm", "two");
    const pinned = (await addWorktree(repo, parent, "pinned", undefined, "tandem-bot/", first)) as Worktree;
    expect(pinned.branch).toBe("tandem-bot/pinned");
    expect(git(pinned.path, "rev-parse", "HEAD").trim()).toBe(first);
    const reason = async (sha: string) => ((await addWorktree(repo, parent, "nowhere", undefined, undefined, sha)) as { reason: string }).reason;
    expect(await reason("b".repeat(40))).toContain("not in the repository");
    expect(await reason("HEAD")).toContain("not in the repository");
    expect(await reason("--help")).toContain("not in the repository");
  });

  it("sums up a commit, binary files counted without lines", async () => {
    const repo = repository("summed");
    const worktree = await made("summed", repo);
    writeFileSync(path.join(worktree.path, "blob"), Buffer.from([0, 1, 2]));
    writeFileSync(path.join(worktree.path, "new.txt"), "first\nsecond\nthird\n");
    await commitWorktree(worktree, "add");
    expect(await commitSummary(worktree)).toEqual({ added: 3, removed: 0, files: 2, snippet: "+first\n+second" });
    expect(await commitSummary({ repo, branch: "tandem/none" })).toBeUndefined();
  });
  it("hands over the patch of a commit with secrets removed, cut at a limit, and nothing when git cannot say", async () => {
    const repo = repository("patched");
    const worktree = await made("patched", repo);
    writeFileSync(path.join(worktree.path, "new.txt"), "key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789\n" + "line\n".repeat(50));
    await commitWorktree(worktree, "add");
    const patch = (await commitPatch(worktree))!;
    expect(patch).toContain("+++ b/new.txt");
    expect(patch).not.toContain("sk-ant-api03");
    expect(await commitPatch(worktree, 100)).toMatch(/\[the patch goes on; it was cut here\]$/);
    expect(await commitPatch({ repo, branch: "tandem/none" })).toBeUndefined();
  });
  it("starts on an earlier branch when it is still there", async () => {
    const repo = repository("carried");
    git(repo, "checkout", "-q", "-b", "tandem/before");
    writeFileSync(path.join(repo, "b.txt"), "kept");
    git(repo, "add", "b.txt");
    git(repo, "commit", "-qm", "two");
    git(repo, "checkout", "-q", "main");
    const carried = (await addWorktree(repo, parent, "after", "tandem/before")) as Worktree;
    expect(existsSync(path.join(carried.path, "b.txt"))).toBe(true);
    const fresh = (await addWorktree(repo, parent, "lost", "tandem/deleted")) as Worktree;
    expect(existsSync(path.join(fresh.path, "b.txt"))).toBe(false);
  });

  it("starts from the last commit without running the repository's hooks", async () => {
    const repo = repository("hooked");
    writeFileSync(path.join(repo, ".git", "hooks", "post-checkout"), `#!/bin/sh\ntouch ${at("hook-ran")}\n`, { mode: 0o755 });
    writeFileSync(path.join(repo, "a.txt"), "uncommitted");
    const worktree = await made("first", repo);
    expect(worktree).toMatchObject({ repo, branch: "tandem/first", path: path.join(parent, "first"), common: path.join(repo, ".git") });
    expect(worktree.commit).toMatch(/^[0-9a-f]{7,}$/);
    expect(readFileSync(path.join(worktree.path, "a.txt"), "utf8")).toBe("one");
    expect(existsSync(at("hook-ran"))).toBe(false);
  });

  it("is removed only when nothing would be lost, and keeps an unmerged branch", async () => {
    const repo = repository("removal");
    const dirty = await made("dirty", repo);
    writeFileSync(path.join(dirty.path, "a.txt"), "work");
    await expect(removeWorktree(dirty)).rejects.toThrow("modified");
    git(dirty.path, "commit", "-qam", "work");
    expect(await removeWorktree(dirty)).toEqual({ branchKept: true });
    expect(git(repo, "branch", "--list", "tandem/dirty")).toContain("tandem/dirty");
    const clean = await made("clean", repo);
    expect(await removeWorktree(clean)).toEqual({ branchKept: false });
    expect(existsSync(clean.path)).toBe(false);
  });
});

const storage = at("Tandem");
const policyFor = (worktree: Worktree): Policy => ({
  folders: [
    { path: worktree.path, access: "rw", trusted: true },
    { path: worktree.repo, access: "ro", trusted: true },
    { path: storage, access: "rw", trusted: true },
  ],
  rules: [],
  allowedHosts: [],
  closed: [at("Tandem", ".worktrees")],
  worktree,
});

describe("a thread's worktree", () => {
  it("is closed to everyone it was not given to", async () => {
    const repo = repository("closed");
    const mine = await made("mine", repo);
    const theirs = await made("theirs", repo);
    const policy = policyFor(mine);
    const kind = (type: "read" | "write", target: string) => decide("executor", { type, path: target }, policy).kind;
    expect([kind("read", path.join(mine.path, "a.txt")), kind("write", path.join(mine.path, "a.txt"))]).toEqual(["allow", "allow"]);
    expect([kind("read", path.join(theirs.path, "a.txt")), kind("write", path.join(theirs.path, "a.txt"))]).toEqual(["deny", "deny"]);
    expect([kind("write", path.join(repo, "a.txt")), kind("write", path.join(storage, "note.md"))]).toEqual(["deny", "allow"]);
    expect(decide("executor", { type: "command", argv: ["ls"], cwd: theirs.path }, policy).kind).toBe("deny");
    expect(sandboxProfile(policy, at("tmp"), false)).toContain("deny file-read* file-write*");
  });
});

describe("a checkout's git data", () => {
  it("is not followed to somewhere a command could have written", async () => {
    const repo = repository("redirected");
    mkdirSync(at("redirected", "evil"));
    execFileSync("cp", ["-R", path.join(repo, ".git", "HEAD"), path.join(repo, ".git", "config"), path.join(repo, ".git", "objects"), path.join(repo, ".git", "refs"), path.join(repo, "evil")]);
    writeFileSync(path.join(repo, ".git", "commondir"), "../evil\n");
    expect(await addWorktree(repo, parent, "redirected")).toEqual({ reason: "the repository keeps its git data somewhere unusual" });
  });

  it("still allows a project that is itself a linked worktree", async () => {
    const repo = repository("main-checkout");
    git(repo, "worktree", "add", "-q", "-b", "side", at("linked"));
    expect(await made("from-linked", at("linked"))).toMatchObject({ common: path.join(repo, ".git") });
  });

  it("forgets a checkout that was deleted by hand", async () => {
    const repo = repository("gone");
    const worktree = await made("gone", repo);
    rmSync(worktree.path, { recursive: true });
    expect(await removeWorktree(worktree)).toEqual({ branchKept: false });
    expect(git(repo, "worktree", "list")).not.toContain("gone/");
  });

  it("gets the thread's changes as a commit on its branch, whatever its .git file says", async () => {
    const repo = repository("committed");
    git(repo, "config", "user.name", "t");
    git(repo, "config", "user.email", "t@example.com");
    const worktree = await made("committed", repo);
    expect(await commitWorktree(worktree, "nothing")).toBeNull();
    writeFileSync(path.join(worktree.path, "a.txt"), "two");
    writeFileSync(path.join(worktree.path, ".git"), "gitdir: /nowhere\n");
    expect(await commitWorktree(worktree, "Change a")).toMatch(/^[0-9a-f]{7,}$/);
    expect(git(repo, "log", "-1", "--format=%an %s", "tandem/committed").trim()).toBe("t Change a");
    expect(readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("one");

    // Pointed at your branch behind Tandem's back, it commits nothing.
    writeFileSync(path.join(worktree.admin, "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(path.join(worktree.path, "a.txt"), "three");
    await expect(commitWorktree(worktree, "no")).rejects.toMatchObject({ stderr: expect.stringContaining("no longer on") });
    expect(git(repo, "log", "-1", "--format=%s", "main").trim()).not.toBe("no");
    // Nor when it is on no branch at all.
    writeFileSync(path.join(worktree.admin, "HEAD"), `${git(repo, "rev-parse", "main").trim()}\n`);
    await expect(commitWorktree(worktree, "no")).rejects.toMatchObject({ stderr: expect.stringContaining("no longer on") });
  });
});

describe.runIf(process.platform === "darwin" && !process.env["TANDEM_SANDBOX"])("commands near git data", () => {
  const shell = (policy: Policy, cwd: string) => {
    const tool = commandTool("executor", policy, cwd, { approve: async () => true });
    return (script: string) => tool.run({ argv: ["sh", "-c", script] }, new AbortController().signal);
  };

  it("in a worktree can read the history and write none of it", async () => {
    const repo = repository("sandboxed");
    const mine = await made("work", repo);
    const theirs = await made("other", repo);
    const run = shell(policyFor(mine), mine.path);
    const object = git(repo, "rev-parse", "HEAD:a.txt").trim();
    const loose = path.join(repo, ".git", "objects", object.slice(0, 2), object.slice(2));

    expect(await run("echo two > a.txt && git status --porcelain && git diff")).toContain("a.txt");
    for (const script of [
      "git add a.txt",
      "git -c user.name=t -c user.email=t@example.com commit -qam two",
      `echo x > ${repo}/a.txt`,
      `echo x > ${repo}/.git/refs/heads/main`,
      `chmod u+w ${loose}`,
      `rm -f ${loose}`,
      `echo x > ${repo}/.git/objects/planted`,
      `echo x > ${mine.admin}/commondir`,
      `echo x > ${repo}/.git/config`,
      `cat ${theirs.path}/a.txt`,
      `echo x > ${theirs.path}/a.txt`,
    ]) {
      await expect(run(script), script).rejects.toThrow("exit code");
    }
    expect(readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("one");
  });

  it("in the user's checkout cannot redirect git", async () => {
    const repo = repository("own-checkout");
    const run = shell({ folders: [{ path: repo, access: "rw", trusted: true }], rules: [], allowedHosts: [] }, repo);
    mkdirSync(path.join(repo, ".git", "worktrees", "w"), { recursive: true });
    for (const file of [".git/commondir", ".git/CommonDir", ".git/worktrees/w/commondir", ".git/worktrees/w/gitdir"]) {
      await expect(run(`echo ../evil > ${file}`), file).rejects.toThrow("exit code");
    }
  });
});
