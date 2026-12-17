import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Tool } from "@tandem/core";
import { isNeverRead } from "./never-read.ts";
import { decide, isDenied, type Policy, type Role } from "./policy.ts";
import { redact } from "./redact.ts";
import { wrapUntrusted } from "./untrusted.ts";

export const maxFileBytes = 1024 * 1024;
const maxResults = 200;
const skippedDirectories = new Set([".git", "node_modules", ".worktrees", "target", "dist"]);

export function stringInput(input: unknown, key: string): string {
  const value = (input as Record<string, unknown> | null)?.[key];
  if (typeof value !== "string" || value === "") throw new Error(`"${key}" must be a non-empty string`);
  return value;
}

export function readText(file: string): string {
  // The policy resolved every link, so a link here appeared after the check.
  const handle = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stats = fstatSync(handle);
    if (!stats.isFile()) throw new Error("not a file");
    if (stats.size > maxFileBytes) throw new Error("file is larger than 1 MB");
    return readFileSync(handle, "utf8");
  } finally {
    closeSync(handle);
  }
}

// Links are not followed: what they point at is only reachable by reading it, which is checked.
function* walk(directory: string, policy: Policy): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (isNeverRead(full) || isDenied(policy, full)) continue;
    if (entry.isDirectory() && !skippedDirectories.has(entry.name)) yield* walk(full, policy);
    if (entry.isFile()) yield full;
  }
}

export const object = (properties: Record<string, string>) => ({
  type: "object",
  properties: Object.fromEntries(Object.entries(properties).map(([k, d]) => [k, { type: "string", description: d }])),
  required: Object.keys(properties),
  additionalProperties: false,
});

/** The text of a file, if the policy lets this role read it. */
export function readAllowed(role: Role, policy: Policy, file: string): string {
  const decision = decide(role, { type: "read", path: file }, policy);
  if (decision.kind !== "allow") throw new Error(decision.reason);
  return redact(readText(decision.path!));
}

/** Read-only file tools. Relative paths start at `cwd`. Every access goes through `decide`. */
export function readTools(role: Role, policy: Policy, cwd: string): Tool[] {
  const allowed = (input: unknown): string => {
    const decision = decide(role, { type: "read", path: path.resolve(cwd, stringInput(input, "path")) }, policy);
    if (decision.kind !== "allow") throw new Error(decision.reason);
    return decision.path!;
  };
  const result = (source: string, text: string) => wrapUntrusted(source, redact(text));
  return [
    {
      name: "read_file",
      description: "Read a text file.",
      parameters: object({ path: "file path" }),
      run: async (input) => {
        const file = allowed(input);
        return result(file, readText(file));
      },
    },
    {
      name: "list_directory",
      description: "List one directory. Directories end with a slash.",
      parameters: object({ path: "directory path" }),
      run: async (input) => {
        const directory = allowed(input);
        const names = readdirSync(directory, { withFileTypes: true })
          .filter((entry) => !isNeverRead(path.join(directory, entry.name)))
          .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
          .sort();
        return result(directory, names.join("\n"));
      },
    },
    {
      name: "search_files",
      description: "Find lines containing some text, case-insensitive, under a directory.",
      parameters: object({ path: "directory path", text: "text to find" }),
      run: async (input, signal) => {
        const directory = allowed(input);
        const needle = stringInput(input, "text").toLowerCase();
        const found: string[] = [];
        for (const file of walk(directory, policy)) {
          signal.throwIfAborted();
          let content: string;
          try {
            content = readText(file);
          } catch {
            continue;
          }
          for (const [index, line] of content.split("\n").entries()) {
            if (line.toLowerCase().includes(needle)) {
              found.push(`${path.relative(directory, file)}:${index + 1}: ${line.trim().slice(0, 200)}`);
            }
          }
          if (found.length >= maxResults) break;
        }
        return result(directory, found.slice(0, maxResults).join("\n") || "no matches");
      },
    },
  ];
}
