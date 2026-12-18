import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { type BotPrefs, defaultBotPrefs, isClock } from "@tandem/core";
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

/** The known preferences, or null when a value is not allowed. */
function checkedPrefs(value: Record<string, unknown>): BotPrefs | null {
  const { on, needsYou, quietFrom, quietTo } = value;
  if (typeof on !== "boolean" || (needsYou !== "now" && needsYou !== "brief") || !isClock(quietFrom) || !isClock(quietTo)) return null;
  return { on, needsYou, quietFrom, quietTo };
}

function writePrivate(file: string, value: unknown) {
  writeFileSync(`${file}.new`, JSON.stringify(value), { mode: 0o600 });
  // A file left by a crash keeps its old mode otherwise.
  chmodSync(`${file}.new`, 0o600);
  renameSync(`${file}.new`, file);
}

/** What the user lets Tandem Bot do on its own, kept in the daemon's private data. */
export function createBot(file: string) {
  const prefsFile = file.replace(/\.json$/, "-prefs.json");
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
  /** Whether it runs, and when it tells the user. A broken file means off: it must not run on what it cannot read. */
  const prefs = (): BotPrefs => {
    if (!existsSync(prefsFile)) return defaultBotPrefs;
    try {
      return checkedPrefs(JSON.parse(readFileSync(prefsFile, "utf8")) as Record<string, unknown>) ?? { ...defaultBotPrefs, on: false };
    } catch {
      return { ...defaultBotPrefs, on: false };
    }
  };
  return {
    rules,
    save(body: Record<string, unknown>): BotRules | null {
      const next = checked({ ...rules(), ...body });
      if (!next) return null;
      writePrivate(file, next);
      return next;
    },
    prefs,
    savePrefs(body: Record<string, unknown>): BotPrefs | null {
      const next = checkedPrefs({ ...prefs(), ...body });
      if (next) writePrivate(prefsFile, next);
      return next;
    },
  };
}
export type BotService = ReturnType<typeof createBot>;
