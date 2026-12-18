import { describe, expect, it } from "vitest";
import { describeSchedule, lastRun, nextRun, parseSchedule } from "../src/index.ts";

// Local time on purpose: schedules are the user's.
const at = (day: number, time = "00:00") => new Date(`2026-12-${String(day).padStart(2, "0")}T${time}:00`).getTime();

describe("schedules", () => {
  it("accepts only whole, valid schedules", () => {
    expect(parseSchedule({ every: "day", at: "02:00" })).toEqual({ every: "day", at: "02:00" });
    expect(parseSchedule({ every: "weekdays", at: "08:30", day: 3 })).toEqual({ every: "weekdays", at: "08:30" });
    expect(parseSchedule({ every: "week", at: "09:00", day: 1 })).toEqual({ every: "week", at: "09:00", day: 1 });
    for (const bad of [undefined, null, 1, {}, { every: "hour", at: "02:00" }, { every: "day", at: "2:00" }, { every: "day", at: "24:00" }, { every: "day", at: 2 }, { every: "week", at: "09:00" }, { every: "week", at: "09:00", day: 7 }, { every: "week", at: "09:00", day: 1.5 }, { every: "week", at: "09:00", day: "1" }]) {
      expect(parseSchedule(bad)).toBeNull();
    }
  });

  it("says when it runs", () => {
    expect(describeSchedule({ every: "day", at: "02:00" })).toBe("Daily at 02:00");
    expect(describeSchedule({ every: "weekdays", at: "08:00" })).toBe("Weekdays at 08:00");
    expect(describeSchedule({ every: "week", at: "09:00", day: 1 })).toBe("Mondays at 09:00");
  });

  it("finds the next and the latest run", () => {
    const daily = { every: "day", at: "02:00" } as const;
    // 2026-12-18 is a Friday.
    expect(nextRun(daily, at(18, "01:00"))).toBe(at(18, "02:00"));
    expect(nextRun(daily, at(18, "02:00"))).toBe(at(19, "02:00"));
    expect(lastRun(daily, at(18, "01:00"))).toBe(at(17, "02:00"));
    expect(lastRun(daily, at(18, "02:00"))).toBe(at(18, "02:00"));
    const weekdays = { every: "weekdays", at: "08:00" } as const;
    expect(nextRun(weekdays, at(18, "09:00"))).toBe(at(21, "08:00"));
    expect(lastRun(weekdays, at(21, "07:00"))).toBe(at(18, "08:00"));
    const mondays = { every: "week", at: "09:00", day: 1 } as const;
    expect(nextRun(mondays, at(18, "09:00"))).toBe(at(21, "09:00"));
    expect(lastRun(mondays, at(18, "09:00"))).toBe(at(14, "09:00"));
  });
});
