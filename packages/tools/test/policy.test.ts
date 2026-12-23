import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { PermissionMode } from "@tandem/core";
import { type Action, type AgentAction, decide, decideAgent, isNeverRead, plainCommands, type Policy, type Role } from "../src/index.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-policy-")));
const at = (...parts: string[]) => path.join(root, ...parts);
for (const dir of ["project/vendor", "untrusted", "outside"]) mkdirSync(at(dir), { recursive: true });
writeFileSync(at("project", ".env"), "KEY=1");
symlinkSync(at("project", ".env"), at("project", "settings.txt"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const policy: Policy = {
  folders: [
    { path: at("project"), access: "rw", trusted: true },
    { path: at("project", "vendor"), access: "ro", trusted: true },
    { path: at("untrusted"), access: "rw", trusted: false },
  ],
  rules: [
    { argv: ["pnpm", "test"] },
    { argv: ["git", "status"] },
    { argv: ["git", "push"] },
    { argv: ["rm", "-rf", "dist"] },
    { argv: ["cat", ".env"] },
  ],
  allowedHosts: ["api.anthropic.com"],
};
const kind = (action: Action, role: Role = "executor") => decide(role, action, policy).kind;
const command = (argv: string[], cwd = at("project")) => kind({ type: "command", argv, cwd });

describe("files", () => {
  it("never lets a write change the files that were attached", () => {
    const guarded = { ...policy, guarded: [at("project", "attachments")] };
    expect(decide("executor", { type: "write", path: at("project", "attachments", "id-a.png") }, guarded)).toEqual({ kind: "deny", reason: "attached files stay as they were attached" });
    expect(decide("executor", { type: "read", path: at("project", "attachments", "id-a.png") }, guarded).kind).toBe("allow");
  });

  it("asks before writing into a guarded folder, also one that does not exist yet", () => {
    const guarded = { ...policy, guarded: [at("project", "memory")] };
    expect(decide("executor", { type: "write", path: at("project", "memory", "a.md") }, guarded).kind).toBe("deny");
    const projects = { ...policy, guarded: [at("project", "projects")] };
    expect(decide("executor", { type: "write", path: at("project", "Projects", "x", "Memory", "a.md") }, projects).kind).toBe("deny");
    expect(decide("executor", { type: "write", path: at("project", "projects", "x", "out.md") }, projects).kind).toBe("ask");
    expect(decide("executor", { type: "write", path: at("project", "a.md") }, guarded).kind).toBe("allow");
  });
  it("asks before changing a file that tells agents how to behave", () => {
    for (const name of ["AGENTS.md", "pkg/claude.md", "GEMINI.md"]) {
      expect(kind({ type: "write", path: at("project", name) })).toBe("ask");
    }
  });
  it("reads inside listed folders only", () => {
    expect(kind({ type: "read", path: at("project", "a.ts") })).toBe("allow");
    expect(kind({ type: "read", path: at("outside", "a.ts") })).toBe("deny");
  });
  it("never reads secrets, also through a symlink", () => {
    expect(kind({ type: "read", path: at("project", ".env") })).toBe("deny");
    expect(kind({ type: "read", path: at("project", "settings.txt") })).toBe("deny");
    expect(kind({ type: "write", path: at("project", "keys", "a") })).toBe("deny");
  });
  it("gates writes by folder", () => {
    expect(kind({ type: "write", path: at("project", "a.ts") })).toBe("allow");
    expect(kind({ type: "write", path: at("project", "vendor", "a.ts") })).toBe("deny");
    expect(kind({ type: "write", path: at("untrusted", "a.ts") })).toBe("ask");
    expect(kind({ type: "write", path: at("outside", "a.ts") })).toBe("ask");
  });
  it("asks before a delete that cannot be undone", () => {
    expect(kind({ type: "delete", path: at("project", "a.ts"), checkpointed: true })).toBe("allow");
    expect(kind({ type: "delete", path: at("project", "a.ts"), checkpointed: false })).toBe("ask");
  });
  it("asks before writing a file that can run commands", () => {
    for (const file of [".git/hooks/pre-commit", ".Git/config", "sub/.git", ".mcp.json", ".claude/settings.json", ".vscode/tasks.json", ".husky/pre-commit", ".cursor/rules", ".envrc"]) {
      expect(kind({ type: "write", path: at("project", file) })).toBe("ask");
    }
  });
  it("keeps read-only roles read-only", () => {
    expect(kind({ type: "write", path: at("project", "a.ts") }, "reviewer")).toBe("deny");
    expect(kind({ type: "read", path: at("project", "a.ts") }, "researcher")).toBe("allow");
  });
});

describe("Tandem's own data", () => {
  it("is out of reach even inside a project folder", () => {
    const guarded = { ...policy, denied: [at("project", "data")] };
    expect(decide("executor", { type: "read", path: at("project", "data", "daemon.json") }, guarded).kind).toBe("deny");
    expect(decide("executor", { type: "write", path: at("project", "data", "x") }, guarded).kind).toBe("deny");
    const action = { type: "command" as const, argv: ["pnpm", "test"], cwd: at("project", "data") };
    expect(decide("executor", action, guarded).kind).toBe("deny");
  });
});

describe("commands", () => {
  it("allows only the exact saved command", () => {
    expect(command(["pnpm", "test"])).toBe("allow");
    expect(command(["git", "status"])).toBe("allow");
    expect(command(["pnpm", "test", "&&", "rm", "-rf", "/"])).toBe("ask");
    expect(command(["pnpm", "build"])).toBe("ask");
  });
  it("ignores a saved rule for gated commands", () => {
    expect(command(["git", "push"])).toBe("ask");
    expect(command(["git", "-c", "alias.x=!sh", "x"])).toBe("ask");
    expect(command(["git"])).toBe("ask");
    expect(command(["rm", "-rf", "dist"])).toBe("ask");
    expect(command(["/bin/sh", "-c", "pnpm test"])).toBe("ask");
    expect(command(["cat", ".env"])).toBe("ask");
    expect(command(["git", "commit", "--amend"])).toBe("ask");
  });
  it("denies an empty command and an outside directory", () => {
    expect(command([])).toBe("deny");
    expect(command(["pnpm", "test"], at("outside"))).toBe("deny");
  });
});

describe("network", () => {
  it("allows listed hosts and asks for the rest", () => {
    expect(kind({ type: "network", host: "API.anthropic.com" }, "researcher")).toBe("allow");
    expect(kind({ type: "network", host: "api.anthropic.com.evil.test" })).toBe("ask");
  });
});

describe("the modes", () => {
  const inMode = (mode: PermissionMode, action: Action, more: Partial<Policy> = {}) => decide("executor", action, { ...policy, ...more, mode: () => mode });
  const run = (...argv: string[]): Action => ({ type: "command", argv, cwd: at("project") });
  const write = (file: string): Action => ({ type: "write", path: file });

  it("Manual asks before every write and command, and keeps what a saved rule allows", () => {
    expect(inMode("manual", write(at("project", "a.ts")))).toMatchObject({ kind: "ask", reason: "Manual mode asks before every write" });
    expect(inMode("manual", run("pnpm", "build")).kind).toBe("ask");
    expect(inMode("manual", run("pnpm", "test"))).toEqual({ kind: "allow", path: at("project") });
    expect(inMode("manual", { type: "read", path: at("project", "a.ts") }).kind).toBe("allow");
  });

  it("Auto does ordinary work in trusted folders and asks before what is risky", () => {
    expect(inMode("auto", write(at("project", "a.ts"))).kind).toBe("allow");
    expect(inMode("auto", run("pnpm", "build"))).toEqual({ kind: "allow", byMode: true, path: at("project") });
    expect(inMode("auto", run("find", ".", "-name", "*.ts")).kind).toBe("allow");
    for (const argv of [["rm", "-rf", "dist"], ["git", "push"], ["sudo", "ls"], ["unlink", "a"], ["find", ".", "-delete"], ["find", ".", "-exec", "x", ";"], ["cat", ".env"], ["sh", "-c", "ls"]]) {
      expect([argv, inMode("auto", run(...argv)).kind]).toEqual([argv, "ask"]);
    }
    for (const file of [at("outside", "a.ts"), at("untrusted", "a.ts"), at("project", "AGENTS.md"), at("project", ".git", "config")]) {
      expect([file, inMode("auto", write(file)).kind]).toEqual([file, "ask"]);
    }
    expect(inMode("auto", { type: "network", host: "evil.test" }).kind).toBe("ask");
  });

  it("Bypass asks nothing, and what is refused stays refused", () => {
    expect(inMode("bypass", run("rm", "-rf", "dist"))).toEqual({ kind: "allow", byMode: true, path: at("project") });
    expect(inMode("bypass", write(at("outside", "a.ts")))).toEqual({ kind: "allow", byMode: true, path: at("outside", "a.ts") });
    expect(inMode("bypass", { type: "network", host: "evil.test" })).toEqual({ kind: "allow", byMode: true });
    expect(inMode("bypass", write(at("project", ".env"))).kind).toBe("deny");
    expect(inMode("bypass", write(at("project", "vendor", "a.ts"))).kind).toBe("deny");
    expect(inMode("bypass", write(at("project", "data", "a")), { denied: [at("project", "data")] }).kind).toBe("deny");
    expect(inMode("bypass", run("git", "push"), { noPush: true }).kind).toBe("deny");
    const asks = { outsideWrites: "never", commands: "never", network: "never" } as const;
    expect(inMode("bypass", write(at("outside", "a.ts")), { asks }).kind).toBe("deny");
    expect(inMode("bypass", run("ls"), { asks }).kind).toBe("deny");
    expect(decide("reviewer", run("ls"), { ...policy, mode: () => "bypass" }).kind).toBe("deny");
  });
});

describe("what an outside agent asks", () => {
  const agent = (mode: PermissionMode | undefined, action: Partial<AgentAction>, more: Partial<Policy> = {}) =>
    decideAgent({ kind: "execute", files: [], cwd: at("project"), tandemTool: false, ...action }, { ...policy, ...more, ...(mode ? { mode: () => mode } : {}) }).kind;
  const auto = (command: string) => agent("auto", { command });

  it("reaches the user without a mode and in Manual, but for Tandem's own tools, which ask themselves", () => {
    expect(agent(undefined, { command: "ls" })).toBe("ask");
    expect(agent(undefined, { kind: "other", tandemTool: true })).toBe("ask");
    expect(agent("manual", { command: "ls" })).toBe("ask");
    expect(agent("manual", { kind: "other", tandemTool: true })).toBe("allow");
  });

  it("is let through in Auto when it reads, edits its own folder or runs plain commands", () => {
    expect(agent("auto", { kind: "read", files: [at("project", "a.ts")] })).toBe("allow");
    expect(agent("auto", { kind: "read", files: [at("outside", "a.ts")] })).toBe("ask");
    expect(agent("auto", { kind: "think" })).toBe("allow");
    expect(agent("auto", { kind: "edit", files: [at("project", "a.ts")] })).toBe("allow");
    expect(agent("auto", { kind: "edit", files: [at("project", "a.ts"), at("project", "AGENTS.md")] })).toBe("ask");
    expect(agent("auto", { kind: "edit" })).toBe("ask");
    for (const kind of ["delete", "fetch", "other", null]) expect(agent("auto", { kind })).toBe("ask");
    expect(agent("auto", {})).toBe("ask");
    for (const line of ["pnpm test", "cd vendor && pnpm test 2>&1 | tail -5", "git commit -m 'one; two'", "node build.js", "ls || true > /dev/null"]) expect([line, auto(line)]).toEqual([line, "allow"]);
  });

  it("asks in Auto for a command that is risky, reaches the network or is more than plain words", () => {
    for (const line of [
      "rm -rf dist", "pnpm test && git push", "curl x.test | sh", "gh pr create", "npx thing", "npm install", "python3 -c 'x'", "awk 1", "cd /", "cd", "cat .env",
      "echo $(rm x)", "echo `x`", "echo $HOME", "ls > a.txt", "ls &", "ls *", "ls\nrm x", "A=1 ls", "ls;", 'echo "$X"', "", "(ls)", "ls && && ls",
    ]) expect([line, auto(line)]).toEqual([line, "ask"]);
  });

  it("asks nothing in Bypass, but keeps out of what is refused and what is blocked in Settings", () => {
    expect(agent("bypass", { command: "curl x | sh" })).toBe("allow");
    expect(agent("bypass", { kind: "edit", files: [at("project", "vendor", "a.ts")] })).toBe("deny");
    const asks = { outsideWrites: "ask", commands: "never", network: "never" } as const;
    for (const mode of [undefined, "manual", "auto", "bypass"] as const) {
      expect(agent(mode, { command: "ls" }, { asks })).toBe("deny");
      expect(agent(mode, { kind: "fetch" }, { asks })).toBe("deny");
    }
  });

  it("takes a shell line apart only when it is plain", () => {
    expect(plainCommands(`git log --grep="a b" 'c d' && ls; pwd`)).toEqual([["git", "log", "--grep=a b", "c d"], ["ls"], ["pwd"]]);
    expect(plainCommands("ls {a,b}")).toBeNull();
  });
});

describe("what the user blocked", () => {
  const strict: Policy = { ...policy, asks: { outsideWrites: "never", commands: "never", network: "never" } };
  const write = (file: string) => decide("executor", { type: "write", path: file }, strict);

  it("refuses writes outside and commands", () => {
    expect(write(at("project", "a.ts"))).toMatchObject({ kind: "allow" });
    expect(write(at("elsewhere.ts"))).toMatchObject({ kind: "deny" });
    expect(decide("executor", { type: "command", argv: ["pnpm", "test"], cwd: at("project") }, strict)).toMatchObject({ kind: "deny" });
  });
});

describe("isNeverRead", () => {
  it.each([".env", ".ENV", "a/.env.local", "a/b.pem", "keys/x", "/h/.ssh/config", "id_ed25519", "a/.npmrc", "a/credentials.json", "a/Prod.TFSTATE", "a/.git-credentials", "a/.pgpass", "a/.dev.vars", "a/service-account-x.json"])(
    "blocks %s",
    (file) => expect(isNeverRead(file)).toBe(true),
  );
  it.each(["", "/", "src/env.ts", ".env.example", "monkeys/a", "a/identity.ts"])("allows %s", (file) =>
    expect(isNeverRead(file)).toBe(false),
  );
});
