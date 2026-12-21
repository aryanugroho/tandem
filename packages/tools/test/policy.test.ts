import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type Action, decide, isNeverRead, type Policy, type Role } from "../src/index.ts";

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
  it("asks before changing what the user kept in their own folder, and still reads it", () => {
    const kept = { ...policy, kept: [at("project", "Cowork")] };
    expect(decide("executor", { type: "write", path: at("project", "cowork", "new", "a.md") }, kept)).toEqual({ kind: "ask", reason: "this is something you keep in your storage folder", path: at("project", "cowork", "new", "a.md") });
    expect(decide("executor", { type: "read", path: at("project", "Cowork", "a.md") }, kept).kind).toBe("allow");
    expect(decide("executor", { type: "write", path: at("project", "other.md") }, kept).kind).toBe("allow");
    expect(decide("executor", { type: "write", path: at("project", "other.md") }, policy).kind).toBe("allow");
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

describe("the user's stricter choices", () => {
  const strict: Policy = { ...policy, asks: { trustedWrites: "ask", outsideWrites: "never", commands: "never", network: "never" } };
  const write = (file: string) => decide("executor", { type: "write", path: file }, strict);

  it("asks for every write in a trusted folder, and refuses writes outside and commands", () => {
    expect(write(at("project", "a.ts"))).toMatchObject({ kind: "ask", reason: "you ask to approve every write" });
    expect(write(at("elsewhere.ts"))).toMatchObject({ kind: "deny" });
    expect(decide("executor", { type: "command", argv: ["pnpm", "test"], cwd: at("project") }, strict)).toMatchObject({ kind: "deny" });
  });
});

describe("isNeverRead", () => {
  it.each([".env", ".ENV", "a/.env.local", "a/b.pem", "keys/x", "/h/.ssh/config", "id_ed25519", "a/.npmrc"])(
    "blocks %s",
    (file) => expect(isNeverRead(file)).toBe(true),
  );
  it.each(["", "/", "src/env.ts", ".env.example", "monkeys/a", "a/identity.ts"])("allows %s", (file) =>
    expect(isNeverRead(file)).toBe(false),
  );
});
