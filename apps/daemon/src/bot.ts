import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { type BotRules, defaultBotRules } from "@tandem/tools";

const choices = { read: ["own", "ask"], ownBranches: ["own", "ask"], outward: ["ask", "never"] } as const;

/** The known rules, or null when a value is not allowed. */
function checked(value: Record<string, unknown>): BotRules | null {
  const result: Record<string, unknown> = {};
  for (const [name, allowed] of Object.entries(choices)) {
    if (!(allowed as readonly unknown[]).includes(value[name])) return null;
    result[name] = value[name];
  }
  return result as BotRules;
}

/** What the user lets Tandem Bot do on its own, kept in the daemon's private data. */
export function createBot(file: string) {
  const rules = (): BotRules => {
    if (!existsSync(file)) return defaultBotRules;
    // A broken file is an error: defaults could be more permissive than what was saved.
    let saved: BotRules | null = null;
    try {
      saved = checked(JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>);
    } catch {
      // Not JSON: the same error, so the file to fix is named.
    }
    if (!saved) throw new Error(`${file} holds a setting that is not allowed; fix or remove it`);
    return saved;
  };
  return {
    rules,
    save(body: Record<string, unknown>): BotRules | null {
      const next = checked({ ...rules(), ...body });
      if (!next) return null;
      writeFileSync(`${file}.new`, JSON.stringify(next), { mode: 0o600 });
      // A file left by a crash keeps its old mode otherwise.
      chmodSync(`${file}.new`, 0o600);
      renameSync(`${file}.new`, file);
      return next;
    },
  };
}
export type BotService = ReturnType<typeof createBot>;
