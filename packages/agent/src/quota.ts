import type { QuotaWindow } from "@tandem/core";

const kinds = new Set(["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet", "seven_day_overage_included", "overage"]);
const statuses = new Set(["allowed", "allowed_warning", "rejected"]);

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});
const fraction = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null);
const time = (seconds: unknown) => (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null);

/**
 * The plan windows in a `_claude/rateLimit` value (claude-agent-acp 0.115, the SDK's `SDKRateLimitInfo`):
 * `utilization` is 0 to 1 and `resetsAt` is in seconds. It is an agent's output, so only known kinds and
 * numbers are taken from it, never its text.
 */
export function quotaWindows(value: unknown): QuotaWindow[] {
  const info = record(value);
  if (!statuses.has(info["status"] as string)) return [];
  const blocked = info["status"] === "rejected";
  const windows = new Map<string, QuotaWindow>();
  for (const [kind, each] of Object.entries(record(info["unifiedWindows"]))) {
    if (!kinds.has(kind)) continue;
    windows.set(kind, { kind, used: fraction(record(each)["utilization"]), resetsAt: time(record(each)["resetsAt"]), blocked: false });
  }
  // The top level speaks of the window that limits now.
  const kind = kinds.has(info["rateLimitType"] as string) ? (info["rateLimitType"] as string) : blocked ? "plan" : null;
  if (kind) {
    const known = windows.get(kind);
    windows.set(kind, {
      kind,
      used: fraction(info["utilization"]) ?? known?.used ?? null,
      resetsAt: time(info["resetsAt"]) ?? known?.resetsAt ?? null,
      blocked,
    });
  }
  return [...windows.values()];
}
