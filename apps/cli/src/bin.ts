#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { defaultPaths } from "@tandem/daemon";
import { runCli } from "./cli.ts";

const terminal = {
  write: (text: string) => void process.stdout.write(text),
  confirm: async (question: string) => {
    // Approvals come from a person at a terminal, never from piped input.
    if (!process.stdin.isTTY) {
      process.stdout.write(`${question} no (not a terminal)\n`);
      return false;
    }
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question(`${question} [y/N] `);
    prompt.close();
    return answer.trim().toLowerCase() === "y";
  },
  run: (file: string, args: string[]) => void execFileSync(file, args, { stdio: "inherit" }),
};

try {
  await runCli(process.argv.slice(2), terminal, defaultPaths().dataDirectory);
} catch (error) {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
}
