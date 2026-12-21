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

export type Versions = (pkg: string) => Promise<{ installed: string | null; latest: string | null }>;

const version = /^\d+\.\d+\.\d+/;

/** What `npm ls -g --json` and `npm view version` said, as a version each, or null where it did not say one. */
export function parseVersions(pkg: string, listed: string, published: string): { installed: string | null; latest: string | null } {
  let installed: string | null = null;
  try {
    installed = (JSON.parse(listed) as { dependencies?: Record<string, { version?: string }> }).dependencies?.[pkg]?.version ?? null;
  } catch {
    // Not a list: it is not installed through npm, or npm could not say.
  }
  const latest = published.trim();
  return { installed: installed && version.test(installed) ? installed : null, latest: version.test(latest) ? latest : null };
}

// It asks npm over the network; the parsing above is what the tests cover.
/* v8 ignore start -- @preserve */
/** Asks npm what is installed globally and what is published. Either is null when it cannot say. */
export const runVersions: Versions = async (pkg) => {
  const ask = (argv: string[]) =>
    new Promise<string>((resolve) => {
      const program = findProgram("npm");
      if (!program) return resolve("");
      execFile(program, argv, { timeout: 20_000, maxBuffer: 1_000_000, env: commandEnvironment(process.env, tmpdir()) }, (error, stdout) => resolve(error ? "" : stdout));
    });
  const [listed, published] = await Promise.all([ask(["ls", "-g", pkg, "--depth=0", "--json"]), ask(["view", pkg, "version"])]);
  return parseVersions(pkg, listed, published);
};
/* v8 ignore stop -- @preserve */

/** Whether `latest` is a newer release than `installed`; false when either is unknown. */
export function isNewer(latest: string | null, installed: string | null): boolean {
  if (!latest || !installed) return false;
  const numbers = (value: string) => value.split(/[.-]/, 3).map(Number);
  const [a, b] = [numbers(latest), numbers(installed)];
  for (let index = 0; index < 3; index++) if (a[index]! !== b[index]!) return a[index]! > b[index]!;
  return false;
}
