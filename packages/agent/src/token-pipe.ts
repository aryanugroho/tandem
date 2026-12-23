import { execFileSync } from "node:child_process";
import { closeSync, constants, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";

// Opens the pipe as descriptor 3 and becomes the CLI. Its path and the pipe's arrive by name, never written into the script.
// The ACP adapter also starts \`auth status\`, which only looks whether a sign-in is there: it gets a stand-in, not the token.
const script = `#!/bin/sh
[ "$1" = auth ] && CLAUDE_CODE_OAUTH_TOKEN=status-only exec "$TANDEM_CLI" "$@"
exec 3<"$TANDEM_TOKEN_PIPE" && exec "$TANDEM_CLI" "$@"
`;

/**
 * Hands a sign-in to an agent's CLI through a pipe it reads once. An environment variable stays readable by every
 * process of the same user, the agent's own commands among them. The folder sits where no agent may write, under a
 * name nobody can guess, and only this run's sandbox may read it.
 */
export function tokenPipe(parent: string, token: string) {
  mkdirSync(parent, { recursive: true });
  const folder = mkdtempSync(path.join(parent, "bridge-"));
  const wrapper = path.join(folder, "cli");
  const pipe = path.join(folder, "token");
  writeFileSync(wrapper, script, { mode: 0o700 });
  execFileSync("/usr/bin/mkfifo", ["-m", "600", pipe]);
  // Opening for writing fails until the CLI is there to read, so nothing waits on it and no file is ever made.
  const waiting = setInterval(() => {
    let end: number;
    try {
      end = openSync(pipe, constants.O_WRONLY | constants.O_NONBLOCK);
    } catch {
      return;
    }
    clearInterval(waiting);
    writeSync(end, token);
    closeSync(end);
    rmSync(pipe, { force: true });
  }, 10);
  return {
    folder,
    wrapper,
    pipe,
    close() {
      clearInterval(waiting);
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
