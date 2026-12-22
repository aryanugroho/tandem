import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { setupToken } from "../src/setup-token.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-setup-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
// A space and a bracket: the path reaches expect as a value, never as part of its script.
const folder = path.join(root, "a [dir]");
mkdirSync(folder);
const program = (name: string, body: string) => {
  const file = path.join(folder, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
  return file;
};
const token = `sk-ant-oat01-${"Ab1_-".repeat(8)}`;
const options = (file: string, over: object = {}) => ({ program: file, profile: path.join(root, "profile"), signal: AbortSignal.timeout(15_000), env: { PATH: process.env["PATH"] }, ...over });

describe("setupToken", () => {
  it("answers the token the CLI prints, drawn in color, and leaves nothing running", async () => {
    const note = path.join(root, "seen");
    const fake = program("claude", `echo "$1 $CLAUDE_CONFIG_DIR $$ $(stty size | cut -d" " -f2) $(/usr/bin/security list-keychains >/dev/null 2>&1 && echo open || echo closed)" > '${note}'\nprintf 'Your token:\\033[1G\\033[33m${token}\\033[0m\\r\\n'\nsleep 30`);
    await expect(setupToken(options(fake))).resolves.toBe(token);
    const [command, profile, pid, columns, keychain] = readFileSync(note, "utf8").trim().split(" ");
    expect([command, profile, keychain]).toEqual(["setup-token", path.join(root, "profile"), "closed"]);
    expect(Number(columns)).toBeGreaterThanOrEqual(1000);
    expect(existsSync(profile!)).toBe(true);
    await expect.poll(() => {
      try {
        return process.kill(Number(pid), 0);
      } catch {
        return false;
      }
    }).toBe(false);
  });

  it("takes a token that ends the output, and no half one or other key", async () => {
    await expect(setupToken(options(program("last", `printf '%s' '${token}'`)))).resolves.toBe(token);
    await expect(setupToken(options(program("none", "echo sk-ant-oat01-short; echo sk-ant-api03-aaaaaaaaaaaaaaaaaaaaaaaa")))).rejects.toThrow("the browser sign-in was not finished");
  });

  it("fails when it cannot start, and stops when cancelled, saying nothing the CLI printed", async () => {
    const waiting = program("waiting", "echo private; sleep 30");
    await expect(setupToken(options(waiting, { sandbox: path.join(root, "missing") }))).rejects.toThrow("the browser sign-in was not finished");
    await expect(setupToken(options(waiting, { signal: AbortSignal.timeout(500) }))).rejects.toThrow("the browser sign-in was not finished");
    await expect(setupToken(options(waiting, { signal: AbortSignal.abort() }))).rejects.toThrow();
  });
});
