import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { findProgram } from "@tandem/agent";
import { commandEnvironment, redact } from "@tandem/tools";

export type Installer = (argv: string[]) => Promise<{ ok: boolean; message: string }>;

/** Runs the one install command the user confirmed, and says how it went. Keys and tokens in the environment are not passed on. */
export const runInstall: Installer = (argv) =>
  new Promise((resolve) => {
    const program = findProgram(argv[0]!);
    if (!program) return resolve({ ok: false, message: `${argv[0]} is not installed. Install Node.js first, then try again.` });
    execFile(program, argv.slice(1), { timeout: 300_000, maxBuffer: 1_000_000, env: commandEnvironment(process.env, tmpdir()) }, (error, stdout, stderr) => {
      // npm writes its reasons to stderr; the end of it is the part that says why.
      const tail = redact(`${stderr}${stdout}`.trim()).slice(-600);
      resolve(error ? { ok: false, message: tail || error.message } : { ok: true, message: tail });
    });
  });
