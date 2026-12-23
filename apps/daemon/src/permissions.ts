import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { defaultGuard, defaultPermissions, heldBack, permissionModes, type ModelProvider, type Permissions, type PermissionSettings, type QuotaGuard, type Spend } from "@tandem/core";
import type { Store } from "@tandem/store";

/** `limitSpend` is absent until the user touches the switch: the limit is off until the user sets an amount and turns it on. */
type Saved = Omit<PermissionSettings, "limitSpend"> & { limitSpend?: boolean; extra?: { day: string; usd: number } };

const choices = {
  mode: permissionModes,
  outsideWrites: ["ask", "never"],
  commands: ["ask", "never"],
  network: ["ask", "never"],
  manyThreads: ["ask", "allow"],
  warnAt: [70, 80, 90],
  atLimit: ["pause", "continue", "switch"],
} as const;
const defaults: Saved = { ...defaultPermissions, ...defaultGuard, dailyLimitUsd: 0 };
const maxDailyLimit = 10_000;

/** The known settings, or null when a value is not allowed. */
function checked(value: Record<string, unknown>): Saved | null {
  const result: Record<string, unknown> = {};
  for (const [name, allowed] of Object.entries(choices)) {
    if (!(allowed as readonly unknown[]).includes(value[name])) return null;
    result[name] = value[name];
  }
  const { dailyLimitUsd: limit, limitSpend, extra, order } = value;
  if (order !== undefined && !(Array.isArray(order) && order.length <= 50 && order.every((id) => typeof id === "string" && /^[\w-]{1,64}$/.test(id)))) return null;
  if (typeof limit !== "number" || !(limit >= 0 && limit <= maxDailyLimit)) return null;
  if (limitSpend !== undefined && typeof limitSpend !== "boolean") return null;
  const bonus = extra as Saved["extra"];
  if (bonus !== undefined && !(typeof bonus?.day === "string" && Number.isFinite(bonus.usd))) return null;
  return { ...(result as Permissions & QuotaGuard), dailyLimitUsd: limit, ...(limitSpend === undefined ? {} : { limitSpend }), ...(bonus ? { extra: bonus } : {}), ...(order?.length ? { order: order as string[] } : {}) };
}

export type PermissionOptions = { file: string; store: Store };

/** What agents may do without asking, and the daily dollar limit on API keys. */
export function createPermissions({ file, store }: PermissionOptions) {
  const load = (): Saved => {
    if (!existsSync(file)) return defaults;
    // A broken file is an error: defaults could be more permissive than what was saved.
    let saved: Saved | null = null;
    try {
      const kept = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      // Before there were modes, asking before every write was a choice of its own.
      saved = checked({ ...defaults, ...(kept["trustedWrites"] === "ask" ? { mode: "manual" } : {}), ...kept });
    } catch {
      // Not JSON: the same error, so the file to fix is named.
    }
    if (!saved) throw new Error(`${file} holds a setting that is not allowed; fix or remove it`);
    return saved;
  };
  const write = (next: Saved) => {
    writeFileSync(`${file}.new`, JSON.stringify(next), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  };
  const settings = (): PermissionSettings => {
    const { extra: _, limitSpend, ...saved } = load();
    return { ...saved, limitSpend: limitSpend ?? false };
  };
  const today = () => new Date().toDateString();
  const extraToday = (saved: Saved) => (saved.extra?.day === today() ? saved.extra.usd : 0);
  const spentUsd = () => store.spentSince(new Date().setHours(0, 0, 0, 0));
  const spend = (): Spend => {
    const saved = load();
    return { limited: settings().limitSpend, limitUsd: saved.dailyLimitUsd + extraToday(saved), spentUsd: spentUsd() };
  };
  // Read at each use, so a choice made stricter reaches a turn already running.
  const live = Object.defineProperties(
    {},
    Object.fromEntries(Object.keys(defaultPermissions).map((name) => [name, { get: () => load()[name as keyof Permissions], enumerable: true }])),
  ) as Permissions;
  return {
    settings,
    spend,
    guardChoices(): QuotaGuard {
      const { warnAt, atLimit, order } = load();
      return { warnAt, atLimit, ...(order ? { order } : {}) };
    },
    /** What a turn needs: read from the file alone, without asking the Keychain for keys. */
    choices(): Permissions {
      load(); // A broken file stops the turn before it starts.
      return live;
    },
    save(body: Record<string, unknown>): PermissionSettings | null {
      const { extra: _, ...change } = body;
      const next = checked({ ...load(), ...change });
      // The user names the amount; Tandem has no default to turn on.
      if (!next || (next.limitSpend === true && !(next.dailyLimitUsd > 0))) return null;
      write(next);
      return settings();
    },
    /** Room for one more dollar, for today only: spend can already be past the limit. */
    allow(): Spend {
      const saved = load();
      const limit = Math.max(saved.dailyLimitUsd + extraToday(saved), spentUsd());
      write({ ...saved, extra: { day: today(), usd: limit + 1 - saved.dailyLimitUsd } });
      return spend();
    },
    /** Whether the day's limit, when it is on, leaves room for `usd` more. */
    room(usd: number): boolean {
      const saved = load();
      return saved.limitSpend !== true || !(saved.dailyLimitUsd > 0) || spentUsd() + usd <= saved.dailyLimitUsd + extraToday(saved);
    },
    /** A model whose calls are priced stops once the day's limit is reached. */
    guard(model: string, provider: ModelProvider): ModelProvider {
      // shortcut: only Claude prices are known, so only Claude chat calls are held, and a call is held once the limit
      // is reached rather than when it would cross it. Pictures are checked up front with `room`, on their own estimate.
      if (!model.startsWith("anthropic:")) return provider;
      return {
        stream(request) {
          const saved = load();
          if (saved.limitSpend === true && saved.dailyLimitUsd > 0 && spentUsd() >= saved.dailyLimitUsd + extraToday(saved)) throw new Error(heldBack);
          return provider.stream(request);
        },
      };
    },
  };
}
export type PermissionService = ReturnType<typeof createPermissions>;
