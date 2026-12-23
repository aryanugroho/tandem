import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { commandEnvironment, keychainClosed } from "@tandem/tools";
import { killTree } from "./process.ts";

// Control sequences a terminal program draws with: colors, cursor moves, titles.
const drawing = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
// Only whole: the character after it shows that no more of it is still on the way.
const issued = /sk-ant-oat01-[\w-]{20,1000}(?=[^\w-])/;

export type SetupOptions = {
  /** The Claude CLI. */
  program: string;
  /** Tandem's own profile of it. */
  profile: string;
  signal: AbortSignal;
  env?: NodeJS.ProcessEnv;
  /** Overrides `expect` and `sandbox-exec`, for tests. */
  expect?: string;
  sandbox?: string;
};

/**
 * Runs `claude setup-token`, which opens the browser and prints a one-year token once the user approves there, and
 * answers that token. It draws a screen, so it gets a terminal wide enough never to break the token in two. The
 * Keychain stays closed to it, and nothing it prints is kept or shown.
 */
export async function setupToken(options: SetupOptions): Promise<string> {
  const { program, profile, signal, env = process.env, expect = "/usr/bin/expect", sandbox = "/usr/bin/sandbox-exec" } = options;
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  const temporary = mkdtempSync(path.join(tmpdir(), "tandem-sign-in-"));
  // The path is read from the environment, so nothing in it is ever taken for a command of expect's.
  const script = "set timeout -1; set stty_init {cols 2000 rows 50}; spawn -noecho $env(TANDEM_CLAUDE) setup-token; expect eof";
  const environment = { ...commandEnvironment(env, temporary), CLAUDE_CONFIG_DIR: profile, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", TANDEM_CLAUDE: program };
  try {
    signal.throwIfAborted();
    const child = spawn(sandbox, ["-p", keychainClosed, expect, "-c", script], { cwd: temporary, env: environment, detached: true, stdio: ["ignore", "pipe", "ignore"] });
    let stop!: () => void;
    try {
      return await new Promise<string>((resolve, reject) => {
        let out = "";
        const fail = () => reject(new Error("the browser sign-in was not finished"));
        const read = (more: string) => {
          out = `${out}${more}`.slice(-20_000);
          const found = issued.exec(out.replace(drawing, " "))?.[0];
          if (found) resolve(found);
        };
        stop = () => fail();
        signal.addEventListener("abort", stop, { once: true });
        child.stdout.on("data", (chunk: Buffer) => read(chunk.toString()));
        child.on("error", fail).on("close", () => {
          read("\n");
          fail();
        });
      });
    } finally {
      signal.removeEventListener("abort", stop);
      killTree(child);
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
