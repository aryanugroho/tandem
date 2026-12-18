/** When a job runs, in the user's local time. */
export type Schedule = { every: "day" | "weekdays" | "week"; at: string; day?: number };

const time = /^([01]\d|2[0-3]):([0-5]\d)$/;
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The schedule a request describes, or null when any part of it is not allowed. */
export function parseSchedule(value: unknown): Schedule | null {
  const { every, at, day } = (value ?? {}) as Record<string, unknown>;
  if ((every !== "day" && every !== "weekdays" && every !== "week") || typeof at !== "string" || !time.test(at)) return null;
  if (every !== "week") return { every, at };
  return typeof day === "number" && Number.isInteger(day) && day >= 0 && day <= 6 ? { every, at, day } : null;
}

export function describeSchedule(schedule: Schedule): string {
  if (schedule.every === "day") return `Daily at ${schedule.at}`;
  if (schedule.every === "weekdays") return `Weekdays at ${schedule.at}`;
  return `${weekdays[schedule.day!]}s at ${schedule.at}`;
}

// The run time on the day `offset` days from the one `from` falls in, when the schedule runs that day.
function onDay(schedule: Schedule, from: number, offset: number): number | null {
  const [hours, minutes] = schedule.at.split(":").map(Number);
  const day = new Date(from);
  const at = new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset, hours, minutes);
  const weekday = at.getDay();
  const runs = schedule.every === "day" || (schedule.every === "weekdays" ? weekday >= 1 && weekday <= 5 : weekday === schedule.day);
  return runs ? at.getTime() : null;
}

/** The first run after `after`. */
export function nextRun(schedule: Schedule, after: number): number {
  for (let offset = 0; ; offset++) {
    const at = onDay(schedule, after, offset);
    if (at !== null && at > after) return at;
  }
}

/** The latest run at or before `now`. */
export function lastRun(schedule: Schedule, now: number): number {
  for (let offset = 0; ; offset--) {
    const at = onDay(schedule, now, offset);
    if (at !== null && at <= now) return at;
  }
}
