import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { type AgentSettings, defaultAgentSettings, maxThreadsAtOnce } from "@tandem/core";

export function loadAgentSettings(file: string): AgentSettings {
  // A broken file is an error: defaults could be more permissive than what was saved.
  return existsSync(file) ? { ...defaultAgentSettings, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<AgentSettings>) } : defaultAgentSettings;
}

/** Saves the known settings in `body` over the saved ones. Null when a value is not allowed. */
export function saveAgentSettings(file: string, body: Record<string, unknown>): AgentSettings | null {
  const { showPlan, threads } = { ...loadAgentSettings(file), ...body };
  if (typeof showPlan !== "boolean" || !Number.isInteger(threads) || (threads as number) < 1 || (threads as number) > maxThreadsAtOnce) return null;
  const next = { showPlan, threads: threads as number };
  writeFileSync(`${file}.new`, JSON.stringify(next), { mode: 0o600 });
  renameSync(`${file}.new`, file);
  return next;
}
