import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { type AgentSettings, defaultAgentSettings, maxThreadsAtOnce } from "@tandem/core";
import { isModelSpec } from "@tandem/providers";

/** The known settings, or null when a value is not allowed. */
function checked(value: Record<string, unknown>): AgentSettings | null {
  const { showPlan, threads, model } = value;
  if (typeof showPlan !== "boolean" || !Number.isInteger(threads) || (threads as number) < 1 || (threads as number) > maxThreadsAtOnce) return null;
  if (model !== undefined && !isModelSpec(model)) return null;
  return { showPlan, threads: threads as number, ...(model === undefined ? {} : { model }) };
}

export function loadAgentSettings(file: string): AgentSettings {
  if (!existsSync(file)) return defaultAgentSettings;
  // A broken file is an error: defaults could be more permissive than what was saved.
  const saved = checked({ ...defaultAgentSettings, ...(JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) });
  if (!saved) throw new Error(`${file} holds a setting that is not allowed`);
  return saved;
}

/** Saves the known settings in `body` over the saved ones. Null when a value is not allowed. */
export function saveAgentSettings(file: string, body: Record<string, unknown>): AgentSettings | null {
  const next = checked({ ...loadAgentSettings(file), ...body });
  if (!next) return null;
  writeFileSync(`${file}.new`, JSON.stringify(next), { mode: 0o600 });
  renameSync(`${file}.new`, file);
  return next;
}
