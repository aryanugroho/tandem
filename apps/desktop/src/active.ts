import type { Home } from "@tandem/core";
import type { Project, SessionSummary } from "@tandem/store";
import { useCallback, useEffect, useState } from "react";
import { ago, clock } from "./view.ts";

/** A chat in which something is going on, or that the user has not looked at since it went quiet. */
export type ActiveChat = {
  session: SessionSummary;
  state: "running" | "waiting" | "done" | "failed";
  about: string;
  when: string;
};

const order = ["running", "waiting", "done", "failed"];

/** What the sidebar lists under Active, across projects. `viewing` is the chat on screen: it has been looked at. */
export function activeChats(home: Home, sessions: SessionSummary[], projects: Project[], opened: Record<string, number>, viewing: string | null, now: number): ActiveChat[] {
  return sessions
    .flatMap((session): ActiveChat[] => {
      const need = home.needs.find((each) => each.sessionId === session.id);
      if (need) {
        const project = projects.find((each) => each.id === session.projectId)?.name;
        return [{ session, state: "waiting", about: ["Waiting on you", project].filter(Boolean).join(" · "), when: ago(need.at, now) }];
      }
      const runs = home.running.filter((each) => each.sessionId === session.id);
      if (runs.length) {
        const threads = runs.filter((each) => each.threadId !== null).length;
        const plan = home.plans.find((each) => each.sessionId === session.id);
        const about = [threads ? `${threads} ${threads === 1 ? "thread" : "threads"}` : runs[0]!.step, plan && `plan ${plan.done} of ${plan.total}`];
        return [{ session, state: "running", about: about.filter(Boolean).join(" · "), when: ago(Math.min(...runs.map((each) => each.startedAt)), now) }];
      }
      const end = home.ended.find((each) => each.sessionId === session.id);
      if (!end || session.id === viewing || end.at <= (opened[session.id] ?? 0)) return [];
      return [{ session, state: end.failed ? "failed" : "done", about: end.failed ? "Stopped by an error" : "Done, not opened yet", when: clock(end.at) }];
    })
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
}

const openedKey = "tandem.opened";
function stored(): Record<string, number> {
  try {
    return { ...(JSON.parse(localStorage.getItem(openedKey) ?? "{}") as Record<string, number>) };
  } catch {
    // Edited by hand: nothing has been looked at.
    return {};
  }
}

/** When each chat was last on screen. `news` is anything that changes when a chat does. */
export function useOpened(viewing: string | null, news: unknown) {
  const [opened, setOpened] = useState(stored);
  const mark = useCallback(
    () =>
      setOpened(({ [viewing!]: _, ...others }) => {
        // The newest are last, and only so many are kept.
        const next = Object.fromEntries([...Object.entries(others), [viewing!, Date.now()]].slice(-100));
        localStorage.setItem(openedKey, JSON.stringify(next));
        return next;
      }),
    [viewing],
  );
  useEffect(() => {
    if (!viewing) return;
    mark();
    // Also on the way out: what came in the last moments was on screen too.
    return mark;
  }, [viewing, mark]);
  useEffect(() => {
    if (viewing) mark();
  }, [news]);
  return opened;
}
