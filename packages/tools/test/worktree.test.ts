import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { addWorktree, commandTool, decide, type Policy, removeWorktree, sandboxProfile, type Worktree } from "../src/index.ts";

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

describe.runIf(process.platform === "darwin" && !process.env["TANDEM_SANDBOX"])("commands in a worktree", () => {
  it("can commit there, and touch nothing of the user's", async () => {
    const repo = repository("sandboxed");
    git(repo, "config", "user.name", "t");
    git(repo, "config", "user.email", "t@example.com");
    const mine = await made("work", repo);
    const theirs = await made("other", repo);
    const tool = commandTool("executor", policyFor(mine), mine.path, { approve: async () => true });
    const run = (...argv: string[]) => tool.run({ argv }, new AbortController().signal);
    const main = readFileSync(path.join(repo, ".git", "refs", "heads", "main"), "utf8");

    await run("sh", "-c", "echo two > a.txt && git commit -qam two");
    expect(git(repo, "log", "-1", "--format=%s", "tandem/work").trim()).toBe("two");

    for (const script of [
      `echo x > ${repo}/a.txt`,
      `echo x > ${repo}/.git/refs/heads/main`,
      `git update-ref refs/heads/main HEAD`,
      `echo x > ${mine.admin}/commondir`,
      `echo x > ${mine.admin}/config.worktree`,
      `echo x > ${repo}/.git/config`,
      `cat ${theirs.path}/a.txt`,
      `echo x > ${theirs.path}/a.txt`,
    ]) {
      await expect(run("sh", "-c", script), script).rejects.toThrow("exit code");
    }
    expect(readFileSync(path.join(repo, ".git", "refs", "heads", "main"), "utf8")).toBe(main);
    expect(readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("one");
  });
});
