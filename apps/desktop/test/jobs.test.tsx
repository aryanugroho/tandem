import type { Schedule } from "@tandem/core";
import type { JobRun } from "@tandem/store";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Client, JobDraft, JobView } from "../src/api.ts";
import { Jobs } from "../src/Jobs.tsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const hour = 3_600_000;
const day = 24 * hour;
const places = [{ id: "p1", name: "tandem" }];
const daily: Schedule = { every: "day", at: "02:00" };
let counter = 0;
const run = (status: JobRun["status"], at: number, summary = ""): JobRun => ({ id: ++counter, at, status, summary });
const job = (name: string, over: Partial<JobView> = {}): JobView => ({
  id: name,
  name,
  prompt: `Do ${name}`,
  schedule: daily,
  projectId: null,
  model: null,
  enabled: true,
  lastDue: 0,
  createdAt: 0,
  summary: "Daily at 02:00",
  next: Date.now() + hour,
  runs: [],
  ...over,
});

/** A daemon that keeps the jobs it is given. */
function fakeJobs(list: JobView[] = []) {
  const client = {
    jobs: vi.fn(async () => structuredClone(list)),
    createJob: vi.fn(async (draft: JobDraft) => {
      const made = job(draft.name, { ...draft, summary: draft.schedule.every === "week" ? "Mondays at 09:00" : "Daily at 08:00" });
      list.push(made);
      return made;
    }),
    saveJob: vi.fn(async (id: string, change: Partial<JobView>) => {
      const found = list.find((each) => each.id === id)!;
      Object.assign(found, change, change.enabled === false ? { next: null } : {});
      return found;
    }),
    runJob: vi.fn(async (id: string) => void list.find((each) => each.id === id)!.runs.unshift(run("done", Date.now(), "All quiet."))),
    removeJob: vi.fn(async (id: string) => void list.splice(list.findIndex((each) => each.id === id), 1)),
  };
  return { client, list, props: { client: client as unknown as Client, places, onError: vi.fn() } };
}

describe("Jobs", () => {
  it("explains an empty list, and adds a job that is then open", async () => {
    const me = userEvent.setup();
    const { client, props } = fakeJobs();
    render(<Jobs {...props} />);
    await screen.findByText(/No jobs yet/);
    await me.click(screen.getByRole("button", { name: "New job" }));
    const form = screen.getByRole("dialog", { name: "New job" });
    await me.type(within(form).getByRole("textbox", { name: "Name" }), "Brief");
    await me.type(within(form).getByRole("textbox", { name: "What to do" }), "Summarize");
    await me.selectOptions(within(form).getByRole("combobox", { name: "Repeats" }), "week");
    await me.selectOptions(within(form).getByRole("combobox", { name: "Day" }), "1");
    fireTime(within(form).getByLabelText("Time"), "09:00");
    await me.selectOptions(within(form).getByRole("combobox", { name: "Project" }), "p1");
    await me.click(within(form).getByRole("button", { name: "Add job" }));
    expect(client.createJob).toHaveBeenCalledWith({ name: "Brief", prompt: "Summarize", schedule: { every: "week", at: "09:00", day: 1 }, projectId: "p1" });
    expect(await screen.findByRole("complementary", { name: "Brief" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Mondays at 09:00 · tandem · This Mac")).toBeTruthy();
    expect(screen.getByText("Not run yet.")).toBeTruthy();
  });

  it("changes a job, runs it now and deletes it", async () => {
    const me = userEvent.setup();
    const { client, props } = fakeJobs([job("Nightly", { projectId: null })]);
    render(<Jobs {...props} />);
    await me.click(await screen.findByRole("button", { name: /Nightly/ }));
    const side = screen.getByRole("complementary", { name: "Nightly" });
    const inside = within(side);
    // Weekdays have no day; weekly ones have.
    await me.selectOptions(inside.getByRole("combobox", { name: "Repeats" }), "weekdays");
    expect(client.saveJob).toHaveBeenLastCalledWith("Nightly", { schedule: { every: "weekdays", at: "02:00" } });
    fireTime(inside.getByLabelText("Time"), "");
    expect(client.saveJob).toHaveBeenCalledTimes(1);
    fireTime(inside.getByLabelText("Time"), "03:30");
    expect(client.saveJob).toHaveBeenLastCalledWith("Nightly", { schedule: { every: "weekdays", at: "03:30" } });
    await me.selectOptions(inside.getByRole("combobox", { name: "Project" }), "p1");
    expect(client.saveJob).toHaveBeenLastCalledWith("Nightly", { projectId: "p1" });
    await me.selectOptions(inside.getByRole("combobox", { name: "Project" }), "");
    expect(client.saveJob).toHaveBeenLastCalledWith("Nightly", { projectId: null });

    // Only a changed, non-empty text is saved.
    const text = inside.getByRole("textbox", { name: "What to do" });
    await me.click(text);
    await me.tab();
    await me.clear(text);
    await me.tab();
    expect(client.saveJob).toHaveBeenLastCalledWith("Nightly", { projectId: null });
    await me.type(text, "Check dependencies");
    await me.tab();
    expect(client.saveJob).toHaveBeenLastCalledWith("Nightly", { prompt: "Check dependencies" });

    await me.click(inside.getByRole("button", { name: "Run now" }));
    expect(client.runJob).toHaveBeenCalledWith("Nightly");
    await inside.findByText("All quiet.");
    await me.click(inside.getByRole("switch", { name: "Run Nightly" }));
    expect(client.saveJob).toHaveBeenLastCalledWith("Nightly", { enabled: false });
    expect(await screen.findByText("Off")).toBeTruthy();

    await me.click(inside.getByRole("button", { name: "Delete" }));
    expect(client.removeJob).toHaveBeenCalledWith("Nightly");
    await screen.findByText(/No jobs yet/);
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("says how the last run of each job went, and when", async () => {
    const me = userEvent.setup();
    const now = Date.now();
    const list = [
      job("Done", { runs: [run("done", now, "Opened PR"), run("failed", now - day, "no model"), run("held", now - 3 * day)] }),
      job("Failed", { runs: [run("failed", now - hour, "no model")] }),
      job("Held", { runs: [run("held", now)] }),
      job("Skipped", { runs: [run("skipped", now, "busy")] }),
      job("Stopped", { runs: [run("interrupted", now)] }),
      job("Going", { runs: [run("running", now)] }),
      job("Idle", { enabled: false, next: null }),
      job("Later", { next: now + 3 * day }),
    ];
    const { props } = fakeJobs(list);
    render(<Jobs {...props} />);
    await screen.findByText("Failed", { selector: "span.rounded-radius-full" });
    for (const text of ["Held", "Skipped", "Stopped", "Running", "Off"]) expect(screen.getAllByText(text, { selector: "span.rounded-radius-full" })).toHaveLength(1);
    expect(screen.getByText(/^Ran \d\d:\d\d$/)).toBeTruthy();
    expect(screen.getAllByText(/^Next (today|\w{3}) \d\d:\d\d$/, { selector: "span.rounded-radius-full" })).toHaveLength(1);
    await me.click(screen.getByRole("button", { name: /^Done/ }));
    const runs = within(screen.getByRole("region", { name: "Last runs" }));
    expect(runs.getByText("Opened PR")).toBeTruthy();
    expect(runs.getByText(/^today \d\d:\d\d$/)).toBeTruthy();
    expect(runs.getByText(/^yesterday \d\d:\d\d$/)).toBeTruthy();
    expect(runs.getByText(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d\d:\d\d$/)).toBeTruthy();
    expect(runs.getByText("held")).toBeTruthy();
    await me.click(screen.getByRole("button", { name: /^Going/ }));
    expect(within(screen.getByRole("complementary", { name: "Going" })).getByRole("button", { name: "Run now" }).hasAttribute("disabled")).toBe(true);
    expect(within(screen.getByRole("complementary", { name: "Going" })).getByText("Running", { selector: "span.min-w-0" })).toBeTruthy();
    await me.click(screen.getByRole("button", { name: "Close job" }));
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("looks again while shown, and cancels adding", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const me = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { client, list, props } = fakeJobs();
    render(<Jobs {...props} />);
    await screen.findByText(/No jobs yet/);
    list.push(job("Late"));
    const visible = vi.spyOn(document, "visibilityState", "get");
    visible.mockReturnValue("hidden");
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(screen.queryByText("Late")).toBeNull();
    visible.mockReturnValue("visible");
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(await screen.findByText("Late")).toBeTruthy();
    visible.mockRestore();
    await me.click(screen.getByRole("button", { name: "New job" }));
    await me.click(screen.getByRole("button", { name: "Cancel" }));
    await me.click(screen.getByRole("button", { name: "New job" }));
    await me.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(client.createJob).not.toHaveBeenCalled();
  });

  it("reports a daemon that says no", async () => {
    const onError = vi.fn();
    const me = userEvent.setup();
    const failing = new Error("no daemon");
    const { client, props } = fakeJobs([job("Nightly")]);
    client.saveJob.mockRejectedValue(failing);
    client.runJob.mockRejectedValue(failing);
    client.removeJob.mockRejectedValue(failing);
    client.createJob.mockRejectedValue(failing);
    render(<Jobs {...props} onError={onError} />);
    await me.click(await screen.findByRole("button", { name: /Nightly/ }));
    const side = within(screen.getByRole("complementary", { name: "Nightly" }));
    await me.click(side.getByRole("switch", { name: "Run Nightly" }));
    await me.click(side.getByRole("button", { name: "Run now" }));
    await me.click(side.getByRole("button", { name: "Delete" }));
    await me.click(screen.getByRole("button", { name: "New job" }));
    const form = within(screen.getByRole("dialog", { name: "New job" }));
    await me.type(form.getByRole("textbox", { name: "Name" }), "x");
    await me.type(form.getByRole("textbox", { name: "What to do" }), "y");
    await me.click(form.getByRole("button", { name: "Add job" }));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(4));
    client.jobs.mockRejectedValue(failing);
    cleanup();
    render(<Jobs {...props} onError={onError} />);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(5));
  });
});

// A time input takes its value from the browser's own picker, which a test cannot drive.
function fireTime(input: HTMLElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
