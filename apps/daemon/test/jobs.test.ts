import { openStore } from "@tandem/store";
import { describe, expect, it } from "vitest";
import { createJobs } from "../src/jobs.ts";

describe("jobs", () => {
  it("records a run that throws as failed, and does not let it escape", async () => {
    const store = openStore(":memory:");
    const job = store.addJob({ name: "Brief", prompt: "x", schedule: { every: "day", at: "08:00" }, projectId: null, model: null, lastDue: 0 }, 0);
    const jobs = createJobs({ store, clock: () => 1, busy: () => false, run: async () => Promise.reject(new Error("no model")) });
    jobs.start(job);
    await jobs.settled();
    expect(store.runs(job.id, 1)[0]).toMatchObject({ status: "failed", summary: "no model" });
    const odd = createJobs({ store, clock: () => 2, busy: () => false, run: async () => Promise.reject("") });
    odd.start(job);
    await odd.settled();
    expect(store.runs(job.id, 1)[0]).toMatchObject({ status: "failed", summary: "Failed" });
  });
});
