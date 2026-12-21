import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { type AgentSettings, defaultAgentSettings, maxThreadsAtOnce } from "@tandem/core";
import { isModelSpec } from "@tandem/providers";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isName = (value: unknown) => typeof value === "string" && value !== "" && value.length <= 200;
const isRoute = (value: unknown) => isObject(value) && isName(value["to"]) && (value["then"] === undefined || isName(value["then"]));

// Only the two names a route holds are kept.
const known = (routing: NonNullable<AgentSettings["routing"]>) =>
  Object.fromEntries(Object.entries(routing).map(([kind, { to, then }]) => [kind, { to, ...(then === undefined ? {} : { then }) }]));

/** The known settings, or null when a value is not allowed. */
function checked(value: Record<string, unknown>): AgentSettings | null {
  const { showPlan, threads, model, coordinator, routing, useFallback, verify } = value;
  if (typeof showPlan !== "boolean" || !Number.isInteger(threads) || (threads as number) < 1 || (threads as number) > maxThreadsAtOnce) return null;
  if (model !== undefined && !isModelSpec(model)) return null;
  // "" says there is none.
  if (coordinator !== undefined && coordinator !== "" && !(typeof coordinator === "string" && /^[\w-]{1,100}$/.test(coordinator))) return null;
  if (useFallback !== undefined && typeof useFallback !== "boolean") return null;
  if (verify !== undefined && typeof verify !== "boolean") return null;
  if (routing !== undefined && !(isObject(routing) && Object.entries(routing).every(([kind, route]) => (kind === "code" || kind === "research") && isRoute(route)))) return null;
  return {
    showPlan,
    threads: threads as number,
    ...(model === undefined ? {} : { model }),
    ...(coordinator === undefined || coordinator === "" ? {} : { coordinator: coordinator as string }),
    ...(routing === undefined ? {} : { routing: known(routing as NonNullable<AgentSettings["routing"]>) }),
    ...(useFallback === undefined ? {} : { useFallback }),
    ...(verify === undefined ? {} : { verify }),
  };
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
