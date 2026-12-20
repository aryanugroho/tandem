import type { QuotaReading } from "@tandem/core";

export const windowKinds: Record<string, string> = {
  five_hour: "5-hour window",
  seven_day: "weekly window",
  seven_day_opus: "weekly Opus window",
  seven_day_sonnet: "weekly Sonnet window",
  seven_day_overage_included: "weekly window",
  overage: "extra usage",
  plan: "plan limit",
};
export const windowName = (window: QuotaReading) => windowKinds[window.kind]!;

/** A reading says nothing once its window has reset; one without a time is dropped after five hours. */
export const open = (window: QuotaReading) => (window.resetsAt ?? window.at + 5 * 3_600_000) > Date.now();

/** How full a window is, or "used up" when the agent was refused. */
export const usedText = (window: QuotaReading) =>
  window.blocked ? "used up" : window.used === null ? "not said" : `${Math.round(window.used * 100)}% used`;

export function resetText(resetsAt: number | null): string {
  if (resetsAt === null) return "";
  const at = new Date(resetsAt);
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString() ? `resets ${time}` : `resets ${at.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

/** 0 to 1, for bars and limits: a refused window is full, one without a figure counts as empty. */
export const filled = (window: QuotaReading) => (window.blocked ? 1 : (window.used ?? 0));

/** The open windows of one agent, the fullest first. */
export const openWindows = (windows: QuotaReading[], agent: string) =>
  windows
    .filter((window) => window.agent === agent && open(window))
    .sort((a, b) => filled(b) - filled(a));
