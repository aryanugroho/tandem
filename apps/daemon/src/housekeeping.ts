import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mediaKeepDays } from "@tandem/core";

/** How long pictures, recordings and clips stay in storage: 0 is for ever. Kept in the daemon's private data. */
export function createHousekeeping(file: string) {
  return {
    /** A missing or unreadable file means for ever: nothing is ever removed on a guess. */
    days(): number {
      if (!existsSync(file)) return 0;
      try {
        const { keepMediaDays } = JSON.parse(readFileSync(file, "utf8")) as { keepMediaDays?: unknown };
        return mediaKeepDays.find((each) => each === keepMediaDays) ?? 0;
      } catch {
        return 0;
      }
    },
    /** The saved choice, or null when it is not one of the allowed ones. */
    save(days: unknown): number | null {
      const found = mediaKeepDays.find((each) => each === days);
      if (found === undefined) return null;
      writeFileSync(`${file}.new`, JSON.stringify({ keepMediaDays: found }), { mode: 0o600 });
      chmodSync(`${file}.new`, 0o600);
      renameSync(`${file}.new`, file);
      return found;
    },
  };
}
