import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  type ApprovalRequest,
  commandEnvironment,
  type CommandOptions,
  commandTool,
  type Policy,
  type Role,
  agentProfile,
  keychainClosed,
  sandboxProfile,
  showCommand,
} from "../src/index.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-command-test-")));
const at = (...parts: string[]) => path.join(root, ...parts);
for (const dir of ["project/sub", "project/memory", "project/.git/hooks", "project/.git/modules/s/hooks", "project/.git/worktrees/w", "library", "outside", "data"]) mkdirSync(at(dir), { recursive: true });
writeFileSync(at("project", ".env"), "TOKEN=in-env-file");
writeFileSync(at("project", ".env.example"), "TOKEN=template");
writeFileSync(at("data", "daemon.json"), "launch-token");
// Stands in for sandbox-exec so the rest of the tool is tested on any system.
const shim = at("shim.sh");
writeFileSync(shim, '#!/bin/sh\nshift 2\nexec "$@"\n');
chmodSync(shim, 0o755);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const policy: Policy = {
  folders: [
    { path: at("project"), access: "rw", trusted: true },
    { path: at("library"), access: "ro", trusted: true },
  ],
  rules: [{ argv: ["echo", "saved"] }],
  allowedHosts: [],
  denied: [at("data")],
  guarded: [at("project", "memory")],
};

const asked: ApprovalRequest[] = [];
function run(input: unknown, options: Partial<CommandOptions> = {}, role: Role = "executor", signal = new AbortController().signal) {
  const approve = async (request: ApprovalRequest) => (asked.push(request), true);
  return commandTool(role, policy, at("project"), { approve, sandbox: shim, ...options }).run(input, signal);
}
const shell = (script: string, options?: Partial<CommandOptions>) => run({ argv: ["sh", "-c", script] }, options);

describe("showCommand and commandEnvironment", () => {
  it("shows boundaries and characters that would otherwise hide", () => {
    expect(showCommand(["git", "commit", "-m", "two words\n", "a‮b"])).toBe('git commit -m "two words\\n" "a\\u202eb"');
  });
  it("passes on no credentials", () => {
    const env = { PATH: "/custom:/bin", HOME: "/h", OPENAI_API_KEY: "1", GH_TOKEN: "2", AWS_PROFILE: "3", SSH_AUTH_SOCK: "4", TANDEM_DATA: "5", DB_PASSWORD: "6" };
    const safe = commandEnvironment(env, "/t");
    expect(Object.keys(safe).sort()).toEqual(["HOME", "PATH", "TANDEM_SANDBOX", "TMPDIR"]);
    expect(safe["PATH"]!.startsWith("/custom:/bin:/opt/homebrew/bin")).toBe(true);
    expect(commandEnvironment({}, "/t")["PATH"]).toContain("/usr/bin");
  });
});

describe("sandboxProfile", () => {
  it("is closed by default and opens the network only when it was approved", () => {
    const bare = { folders: [], rules: [], allowedHosts: [] };
    expect(sandboxProfile(bare, root, false)).toContain("(deny default)");
    expect(sandboxProfile(bare, root, false)).not.toContain('"*:*"');
    expect(sandboxProfile(bare, root, true)).toContain('(remote ip "*:*")');
    // A folder that cannot be resolved keeps the name it was given.
    writeFileSync(at("file"), "");
    expect(sandboxProfile({ ...bare, denied: [at("file", "below")] }, root, true)).toContain(at("file", "below"));
  });
});

describe("sandboxProfile folders", () => {
  it("keeps a writable folder writable inside a read-only one, and the guarded ones closed after it", () => {
    const profile = sandboxProfile({ folders: [{ path: at("work"), access: "ro", trusted: false }, { path: at("work", "app"), access: "rw", trusted: true }], rules: [], allowedHosts: [], guarded: [at("work", "app", "memory")] }, root, false);
    const lines = profile.split("\n");
    const at_ = (needle: string) => lines.findIndex((line) => line.includes(needle));
    expect(at_(`(deny file-write* (subpath "${at("work")}"))`)).toBeLessThan(at_(`(allow file-write* (subpath "${at("work", "app")}"))`));
    expect(lines.lastIndexOf(`(allow file-write* (subpath "${at("work", "app")}"))`)).toBeLessThan(at_(`(deny file-write* (subpath "${at("work", "app", "memory")}"))`));
  });
});

describe("sandboxProfile files-only folders", () => {
  it("lets no command write in a folder only the file tools may change, while a project inside it stays writable", () => {
    const folders = [{ path: at("work"), access: "rw" as const, trusted: false }, { path: at("work", "app"), access: "rw" as const, trusted: true }];
    const profile = sandboxProfile({ folders, rules: [], allowedHosts: [], fileToolsOnly: [at("work")] }, root, false);
    expect(profile).toContain(`(deny file-write* (subpath "${at("work")}"))`);
    expect(profile.split("\n").filter((line) => line === `(allow file-write* (subpath "${at("work")}"))`)).toEqual([]);
    expect(profile).toContain(`(allow file-write* (subpath "${at("work", "app")}"))`);
  });
});

describe("keychainClosed", () => {
  it("is a profile macOS accepts, under which the security tool cannot run", () => {
    const under = (program: string, ...args: string[]) => spawnSync("/usr/bin/sandbox-exec", ["-p", keychainClosed, program, ...args]).status;
    expect(under("/usr/bin/true")).toBe(0);
    expect(under("/usr/bin/security", "list-keychains")).not.toBe(0);
  });
});

describe("agentProfile", () => {
  it("closes the user's own agent profiles and secrets, and opens only the one Tandem made", () => {
    const bare = { folders: [], rules: [], allowedHosts: [] };
    const profile = path.join(root, "agents", "codex");
    const closed = agentProfile(bare, root, { profile, securityTool: false, locked: [] });
    const lines = closed.split("\n");
    const denied = lines.find((line) => line.startsWith("(deny file-read* file-write*"))!;
    const own = lines.find((line) => line.startsWith("(allow file-read* file-write*"))!;
    // Looking its folder up reads the ones above it, by name only.
    expect(lines.at(-1)).toMatch(new RegExp(`^\\(allow file-read-metadata \\(literal "${path.join(realpathSync(root), "agents")}"\\).*\\(literal "/"\\)\\)$`));
    for (const name of [".claude", ".claude.json", ".codex", ".gemini", ".ssh", "Library/Keychains", "Library/Application Support/Tandem Agents"]) {
      expect(denied).toContain(`/${name}"`);
    }
    expect(own).toBe(`(allow file-read* file-write* (subpath "${path.join(realpathSync(root), "agents", "codex")}"))`);
    expect(closed).toContain("com.apple.SecurityServer");
    const signed = agentProfile(bare, root, { profile, securityTool: true, locked: [] });
    expect(signed).not.toContain("com.apple.SecurityServer");
    expect(signed).not.toContain('Library/Keychains"');
  });
});

describe("run_command", () => {
  it("asks first, then returns the output as redacted, untrusted data", async () => {
    const output = await shell("pwd; echo sk-abcdefghijklmnopqrstuvwxyz >&2");
    expect(output).toMatch(/^exit code 0\n<untrusted /);
    expect(output).toContain(at("project"));
    expect(output).toContain("[redacted]");
    expect(asked.at(-1)).toEqual({ tool: "run_command", path: at("project"), reason: "sh always needs approval", preview: expect.stringContaining('sh -c "pwd; echo') });
  });
  it("refuses the network when it is turned off in Settings", async () => {
    const off = { ...policy, asks: { outsideWrites: "ask" as const, commands: "ask" as const, network: "never" as const } };
    const tool = commandTool("executor", off, at("project"), { approve: async () => true, sandbox: shim });
    await expect(tool.run({ argv: ["echo", "hi"], network: true }, new AbortController().signal)).rejects.toThrow("turned off");
  });

  it("runs without asking as its mode says, and tells who let it", async () => {
    const seen: string[] = [];
    const tool = (mode: "auto" | "bypass") =>
      commandTool("executor", { ...policy, mode: () => mode }, at("project"), { approve: async () => (seen.push("asked"), true), unasked: (argv, by) => seen.push(`${argv[1]} ${by}`), sandbox: shim });
    const go = (mode: "auto" | "bypass", input: object) => tool(mode).run(input, new AbortController().signal);
    await go("auto", { argv: ["echo", "saved"] });
    await go("auto", { argv: ["echo", "plain"] });
    await go("auto", { argv: ["echo", "plain"], network: true });
    await go("bypass", { argv: ["echo", "saved"], network: true });
    await go("bypass", { argv: ["sh", "-c", "true"] });
    expect(seen).toEqual(["saved rule", "plain mode", "asked", "saved mode", "-c mode"]);
  });

  it("runs a saved command without asking, except when it wants the network", async () => {
    const before = asked.length;
    await run({ argv: ["echo", "saved"] });
    expect(asked).toHaveLength(before);
    await run({ argv: ["echo", "saved"], network: true });
    expect(asked.at(-1)).toMatchObject({ reason: "it needs the network", preview: "echo saved\n(with network access)" });
  });
  it("runs nothing that was refused, malformed or too long to show", async () => {
    const touch = { argv: ["touch", at("project", "made")] };
    await expect(run(touch, { approve: async () => false })).rejects.toThrow("did not allow");
    await expect(run(touch, {}, "reviewer")).rejects.toThrow("read-only");
    await expect(run({ argv: ["echo", "x".repeat(3000)] })).rejects.toThrow("too long");
    for (const input of [null, { argv: [] }, { argv: "ls" }, { argv: [1] }, { argv: ["a\0"] }]) {
      await expect(run(input)).rejects.toThrow('"argv"');
    }
    await expect(run({ argv: ["ls"], network: "yes" })).rejects.toThrow('"network"');
    expect(existsSync(at("project", "made"))).toBe(false);
  });
  it("reports failures, timeouts and cancellation, and kills what it started", async () => {
    await expect(shell("echo nope; exit 3")).rejects.toThrow(/^exit code 3\n[\s\S]*nope/);
    await expect(shell("sleep 30", { timeoutMs: 50 })).rejects.toThrow("stopped after 0.05s");
    await expect(shell("sleep 30 & echo left")).resolves.toContain("left");
    await expect(run({ argv: ["ls"] }, { sandbox: at("missing") })).rejects.toThrow("ENOENT");

    const cancelled = new AbortController();
    cancelled.abort();
    await expect(run({ argv: ["ls"] }, {}, "executor", cancelled.signal)).rejects.toThrow("aborted");
    const running = new AbortController();
    const pending = run({ argv: ["sleep", "30"] }, {}, "executor", running.signal);
    setTimeout(() => running.abort(), 50);
    await expect(pending).rejects.toThrow("exit code null");
  });
});

// The real profile, which only macOS can apply, and not from inside itself.
describe.runIf(process.platform === "darwin" && !process.env["TANDEM_SANDBOX"])("the macOS sandbox", () => {
  const real = (script: string, network = false) =>
    run({ argv: ["/bin/sh", "-c", script], network }, { sandbox: "/usr/bin/sandbox-exec" });

  // Each of these is harmless even if it were allowed: it only asks for a version or reads a test file.
  it("does not start helpers that act outside it, or follow links to secrets", async () => {
    await expect(real(`osascript -e 'tell application "Finder" to get name of startup disk'`)).rejects.toThrow("exit code");
    await expect(real("ln .env copy && cat copy")).rejects.toThrow("not permitted");
    await expect(real("ln -s .env link && cat link")).rejects.toThrow("not permitted");
  });

  it("writes in the project and its own temporary folder, nowhere else", async () => {
    await real('echo ok > made.txt && echo ok > "$TMPDIR/t"');
    expect(readFileSync(at("project", "made.txt"), "utf8")).toBe("ok\n");
    for (const target of [at("outside", "x"), at("library", "x"), "memory/x", "AGENTS.md", "agents.MD", ".git/hooks/pre-commit", "sub/.git", ".envrc", ".git/modules/s/hooks/h", ".git/modules/s/config", ".git/worktrees/w/config.worktree", ".env"]) {
      await expect(real(`echo bad > ${target}`)).rejects.toThrow("not permitted");
    }
  });
  it("cannot move the git folder aside to change its hooks", async () => {
    await expect(real("mv .git aside")).rejects.toThrow("not permitted");
    expect(existsSync(at("project", ".git", "hooks"))).toBe(true);
  });
  it("cannot read secrets, Tandem's own data or the Keychain", async () => {
    await expect(real("cat .env")).rejects.toThrow("not permitted");
    await expect(real("cat .env.example")).resolves.toContain("template");
    await expect(real(`cat ${at("data", "daemon.json")}`)).rejects.toThrow("not permitted");
    // Succeeds without a sandbox.
    await expect(real("security list-keychains")).rejects.toThrow("exit code");
  });
  it("cannot leave this machine or signal other processes", async () => {
    await expect(real(`kill -0 ${process.pid}`)).rejects.toThrow("not permitted");
    const reach = `${process.execPath} -e 'require("net").connect(443,"1.1.1.1").on("error",e=>{console.log(e.code);process.exit(1)}).on("connect",()=>process.exit(0))'`;
    await expect(real(reach)).rejects.toThrow("EPERM");
    // Servers and clients on this machine still work, as tests often need both.
    const local = `${process.execPath} -e 'const s=require("net").createServer(c=>c.end()).listen(0,"127.0.0.1",()=>require("net").connect(s.address().port,"127.0.0.1").on("close",()=>s.close()))'`;
    await expect(real(local)).resolves.toContain("exit code 0");
  });
});
