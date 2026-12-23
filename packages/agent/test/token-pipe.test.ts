import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { agentProfile } from "@tandem/tools";
import { afterAll, describe, expect, it } from "vitest";
import { tokenPipe } from "../src/token-pipe.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-pipe-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const token = "sk-ant-oat01-not-a-real-token";

// Not spawnSync: the other end of the pipe is written from this process.
async function launch(handed: ReturnType<typeof tokenPipe>, args: string[], cli: string) {
  const child = spawn(handed.wrapper, args, { env: { TANDEM_TOKEN_PIPE: handed.pipe, TANDEM_CLI: cli } });
  let out = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  const status = await new Promise((resolve) => child.on("close", resolve));
  return { status, out };
}

describe("tokenPipe", () => {
  it("hands the token to the first launch only, and leaves it nowhere", async () => {
    const handed = tokenPipe(path.join(root, "agents"), token);
    expect(await launch(handed, ["/dev/fd/3"], "/bin/cat")).toEqual({ status: 0, out: token });
    expect(existsSync(handed.pipe)).toBe(false);
    expect((await launch(handed, ["/dev/fd/3"], "/bin/cat")).status).not.toBe(0);
    expect(readFileSync(handed.wrapper, "utf8")).not.toContain(token);
    handed.close();
    expect(readdirSync(path.join(root, "agents"))).toEqual([]);
  });

  it("answers the adapter's status check with a stand-in and keeps the token waiting", async () => {
    const handed = tokenPipe(path.join(root, "agents"), token);
    // A CLI that says what sign-in it was given.
    const says = path.join(root, "says");
    writeFileSync(says, '#!/bin/sh\necho "$* $CLAUDE_CODE_OAUTH_TOKEN"\n', { mode: 0o755 });
    expect((await launch(handed, ["auth", "status"], says)).out).toBe("auth status status-only\n");
    expect(existsSync(handed.pipe)).toBe(true);
    handed.close();
    expect(existsSync(handed.folder)).toBe(false);
  });

  // A thread's commands run beside another thread's sign-in, under the same profile.
  it("is out of reach of another run's sandbox, by name, by link or by moving it", () => {
    const agents = path.join(root, "home", "Library/Application Support/Tandem Agents");
    const profile = path.join(agents, "claude");
    const mine = path.join(root, "temporary");
    mkdirSync(profile, { recursive: true });
    mkdirSync(mine);
    const other = tokenPipe(agents, token);
    const own = tokenPipe(agents, token);
    const access = { profile, securityTool: false, locked: [], readable: own.folder };
    const rules = agentProfile({ folders: [], rules: [], allowedHosts: [], denied: [] }, mine, access, path.join(root, "home"));
    const does = (...args: string[]) => spawnSync("/usr/bin/sandbox-exec", ["-p", rules, ...args], { timeout: 5000 }).status === 0;
    expect(does("/bin/cat", own.wrapper)).toBe(true);
    expect(does("/bin/cat", other.wrapper)).toBe(false);
    expect(does("/bin/ls", agents)).toBe(false);
    expect(does("/bin/ln", other.pipe, path.join(mine, "linked"))).toBe(false);
    expect(does("/bin/mv", other.pipe, path.join(mine, "moved"))).toBe(false);
    expect(does("/bin/ln", own.pipe, path.join(agents, "claude", "linked"))).toBe(false);
    expect(does("/bin/rm", own.wrapper)).toBe(false);
    other.close();
    own.close();
  });
});
