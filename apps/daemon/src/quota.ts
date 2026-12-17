import type { Quota } from "@tandem/core";
import type { Store } from "@tandem/store";
import type { PermissionService } from "./permissions.ts";

/** A window this full is almost out. */
const pauseAt = 0.95;

/** What the agents' plans have left, and whether a thread may still start on one. */
export function createQuota(store: Store, permissions: PermissionService) {
  const read = (): Quota => ({ ...permissions.guardChoices(), windows: store.quota() });
  return {
    read,
    /** Why a thread on this agent waits, or null. */
    held(agent: string): string | null {
      const { atLimit, windows } = read();
      const full = windows.some(
        (window) =>
          window.agent === agent &&
          window.resetsAt !== null &&
          window.resetsAt > Date.now() &&
          // "Keep going" also tries a refused plan: a reading can be wrong, and only a run brings a new one.
          !window.passed &&
          (window.blocked || (atLimit !== "continue" && (window.used ?? 0) >= pauseAt)),
      );
      return full ? `held back: ${agent}'s usage window is almost used up` : null;
    },
  };
}
export type QuotaService = ReturnType<typeof createQuota>;
