import { useEffect, useState } from "react";
import type { SettingsPage } from "./Settings.tsx";

/** A screen the user can come back to. */
export type Place =
  | { at: "home" }
  | { at: "settings"; page: SettingsPage }
  | { at: "new"; projectId: string | null }
  | { at: "chat"; id: string; projectId: string | null; bot: boolean; jobs: boolean };

// Whose chat it is arrives after the chat has opened, and does not make it another place.
const keyOf = (place: Place) => (place.at === "chat" ? `chat ${place.id} ${place.jobs}` : JSON.stringify(place));

const longest = 50;

/** Remembers the screens that were shown, for Back and Forward. Each is undefined when there is nowhere to go. */
export function useTrail(place: Place, go: (place: Place) => void) {
  const [trail, setTrail] = useState({ places: [place], now: 0 });
  useEffect(() => {
    setTrail(({ places, now }) => {
      if (keyOf(places[now]!) === keyOf(place)) return { places: places.with(now, place), now };
      // Going somewhere new from the middle drops what was ahead.
      const next = [...places.slice(0, now + 1), place].slice(-longest);
      return { places: next, now: next.length - 1 };
    });
  }, [JSON.stringify(place)]);
  const step = (by: -1 | 1) => {
    const next = trail.places[trail.now + by];
    if (!next) return undefined;
    return () => {
      setTrail({ ...trail, now: trail.now + by });
      go(next);
    };
  };
  return { back: step(-1), forward: step(1) };
}
