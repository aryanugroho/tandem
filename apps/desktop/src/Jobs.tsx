import type { Schedule } from "@tandem/core";
import type { Job, JobRun } from "@tandem/store";
import { CalendarClock, ChevronLeft, CircleAlert, CircleCheck, CirclePause, Play, Plus, X } from "@wonderblok/icons/react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { Client, JobDraft, JobView } from "./api.ts";
import { Modal, Toggle } from "./parts.tsx";
import { useWidth, WidthHandle } from "./width.tsx";
import { clock } from "./view.ts";

const field = "h-[32px] rounded-radius-md border border-line bg-surface px-space-2";
const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
type Place = { id: string; name: string };

/** "today 02:14", "yesterday 02:03", "Mon 02:09". */
function when(at: number) {
  const day = new Date(at).toDateString();
  const label = day === new Date().toDateString() ? "today" : day === new Date(Date.now() - 864e5).toDateString() ? "yesterday" : new Date(at).toLocaleDateString("en-GB", { weekday: "short" });
  return `${label} ${clock(at)}`;
}

/** What a job's row says on the right: how the last run went, or when it comes next. */
function status(job: JobView): { text: string; tone: string } {
  const last = job.runs[0];
  if (!job.enabled) return { text: "Off", tone: "text-ink-2" };
  if (!last) return { text: `Next ${when(job.next!)}`, tone: "text-ink-2" };
  const text = { running: "Running", done: `Ran ${clock(last.at)}`, failed: "Failed", held: "Held", skipped: "Skipped", interrupted: "Stopped" }[last.status];
  return { text, tone: last.status === "done" ? "bg-ok-bg text-ok" : last.status === "failed" ? "bg-danger-bg text-danger" : last.status === "running" || last.status === "held" ? "bg-warn-bg text-warn-ink" : "text-ink-2" };
}

function RunIcon({ run }: { run: JobRun }) {
  if (run.status === "done") return <CircleCheck size={14} className="shrink-0 text-ok" aria-hidden="true" />;
  if (run.status === "failed") return <CircleAlert size={14} className="shrink-0 text-danger" aria-hidden="true" />;
  return <CirclePause size={14} className="shrink-0 text-ink-2" aria-hidden="true" />;
}

function ScheduleFields({ value, onChange }: { value: Schedule; onChange(next: Schedule): void }) {
  const set = (every: Schedule["every"], at = value.at, day = value.day ?? 1): Schedule => (every === "week" ? { every, at, day } : { every, at });
  return (
    <span className="flex items-center gap-space-1">
      <select aria-label="Repeats" value={value.every} onChange={(event) => onChange(set(event.target.value as Schedule["every"]))} className={field}>
        <option value="day">Daily</option>
        <option value="weekdays">Weekdays</option>
        <option value="week">Weekly</option>
      </select>
      {value.every === "week" && (
        <select aria-label="Day" value={value.day} onChange={(event) => onChange(set("week", value.at, Number(event.target.value)))} className={field}>
          {days.map((name, index) => (
            <option key={name} value={index}>
              {name}
            </option>
          ))}
        </select>
      )}
      <input aria-label="Time" type="time" value={value.at} required onChange={(event) => event.target.value && onChange(set(value.every, event.target.value))} className={field} />
    </span>
  );
}

/** Keeps what was just picked on screen while it is saved, rather than snapping back to the last saved time. */
function SavedSchedule({ value, onSave }: { value: Schedule; onSave(next: Schedule): void }) {
  const [shown, setShown] = useState(value);
  useEffect(() => setShown(value), [value.every, value.at, value.day]);
  return (
    <ScheduleFields
      value={shown}
      onChange={(next) => {
        setShown(next);
        onSave(next);
      }}
    />
  );
}

function NewJob({ client, places, onClose, onAdded, onError }: { client: Client; places: Place[]; onClose(): void; onAdded(job: JobView): void; onError(cause: unknown): void }) {
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [schedule, setSchedule] = useState<Schedule>({ every: "day", at: "08:00" });
  const [projectId, setProjectId] = useState("");
  const [pending, setPending] = useState(false);
  const add = (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    const draft: JobDraft = { name, prompt, schedule, projectId: projectId || null };
    client.createJob(draft).then((job) => (onAdded(job), onClose()), (cause) => (setPending(false), onError(cause)));
  };
  return (
    <Modal onClose={onClose}>
      <form role="dialog" aria-modal="true" aria-label="New job" onSubmit={add} className="flex max-h-[90vh] w-[480px] flex-col gap-space-3 overflow-y-auto rounded-radius-ml bg-surface p-space-5 shadow-xl">
        <div className="flex items-start gap-space-3">
          <div className="flex-1">
            <h2 className="text-ui-strong">New job</h2>
            <p className="text-ui-meta text-ink-2">Tandem Bot does this on its own, within its rules.</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="flex size-[24px] items-center justify-center">
            <X size={14} />
          </button>
        </div>
        <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
          Name
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} required className={`${field} text-ink`} />
        </label>
        <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
          What to do
          <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} required rows={4} className="rounded-radius-md border border-line bg-surface p-space-2 text-ink" />
        </label>
        <div className="flex items-center justify-between text-ui-label text-ink-2">
          When
          <ScheduleFields value={schedule} onChange={setSchedule} />
        </div>
        <label className="flex items-center justify-between text-ui-label text-ink-2">
          Project
          <select aria-label="Project" value={projectId} onChange={(event) => setProjectId(event.target.value)} className={field}>
            <option value="">All projects</option>
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center justify-end gap-space-2">
          <button type="button" onClick={onClose} className="h-[30px] px-space-3">
            Cancel
          </button>
          <button type="submit" disabled={pending} className="h-[30px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary disabled:opacity-40">
            Add job
          </button>
        </div>
      </form>
    </Modal>
  );
}

const row = "flex min-h-[44px] items-center justify-between gap-space-3 text-ink-2";

function Detail({ job, places, onSave, onRun, onRemove, onClose }: { job: JobView; places: Place[]; onSave(change: Partial<JobDraft & Pick<Job, "enabled">>): void; onRun(): void; onRemove(): void; onClose(): void }) {
  const size = useWidth({ key: "tandem.jobWidth", usual: 360, min: 300, max: 800 });
  return (
    <div className="relative flex max-w-[60%] min-w-[300px] shrink-0" style={{ width: size.width }}>
    <WidthHandle label="Job width" edge="left" size={size} />
    <aside aria-label={job.name} className="flex min-w-0 flex-1 flex-col gap-space-3 overflow-y-auto border-l border-line p-space-4">
      <div className="flex items-center gap-space-2">
        <button type="button" aria-label="Close job" onClick={onClose} className="flex size-[24px] items-center justify-center">
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <h3 className="flex-1 truncate text-ui-strong">{job.name}</h3>
        <Toggle label={`Run ${job.name}`} on={job.enabled} onChange={(enabled) => onSave({ enabled })} />
      </div>
      <label className="flex flex-col gap-space-1 rounded-radius-md bg-bg p-space-3 text-ui-label text-ink-2">
        What to do
        <textarea
          key={job.prompt}
          defaultValue={job.prompt}
          rows={5}
          onBlur={(event) => event.target.value.trim() && event.target.value !== job.prompt && onSave({ prompt: event.target.value })}
          className="resize-none bg-transparent text-ui-body text-ink"
        />
      </label>
      <div className={row}>
        Schedule
        <SavedSchedule value={job.schedule} onSave={(schedule) => onSave({ schedule })} />
      </div>
      <label className={row}>
        Project
        <select aria-label="Project" value={job.projectId ?? ""} onChange={(event) => onSave({ projectId: event.target.value || null })} className={field}>
          <option value="">All projects</option>
          {places.map((place) => (
            <option key={place.id} value={place.id}>
              {place.name}
            </option>
          ))}
        </select>
      </label>
      <p className={row}>
        Runs on <span className="text-ink">This Mac</span>
      </p>
      <p className={row}>
        If it needs me <span className="text-ink">Hold until I'm back</span>
      </p>
      <p className={row}>
        If quota runs low <span className="text-ink">Wait for the reset</span>
      </p>
      <section aria-label="Last runs" className="flex flex-col gap-space-2">
        <h4 className="text-ui-label text-ink-2">Last runs</h4>
        {job.runs.length === 0 && <p className="text-ui-meta text-ink-2">Not run yet.</p>}
        {job.runs.map((run) => (
          <p key={run.id} className="flex items-center gap-space-2 text-ui-meta">
            <RunIcon run={run} />
            <span className="min-w-0 flex-1 truncate">{run.status === "running" ? "Running" : run.summary || run.status}</span>
            <span className="shrink-0 text-ink-2">{when(run.at)}</span>
          </p>
        ))}
      </section>
      <div className="flex items-center gap-space-2">
        <button type="button" onClick={onRun} disabled={job.runs[0]?.status === "running"} className="flex h-[30px] items-center gap-space-1 rounded-radius-md border border-line px-space-3 disabled:opacity-40">
          <Play size={14} aria-hidden="true" />
          Run now
        </button>
        <button type="button" onClick={onRemove} className="h-[30px] rounded-radius-md border border-line px-space-3 text-danger">
          Delete
        </button>
      </div>
    </aside>
    </div>
  );
}

/** What Tandem Bot does on a schedule, and how the last runs went. */
export function Jobs({ client, places, onError }: { client: Client; places: Place[]; onError(cause: unknown): void }) {
  const [jobs, setJobs] = useState<JobView[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => void client.jobs().then(setJobs, onError), [client, onError]);
  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === "hidden" || load(), 5000);
    return () => clearInterval(timer);
  }, [load]);
  const job = jobs.find((each) => each.id === picked);
  const named = (id: string | null) => places.find((place) => place.id === id)?.name ?? "All projects";
  return (
    <div className="flex min-h-0 flex-1">
      <section aria-label="Jobs" className="flex min-w-0 flex-1 flex-col gap-space-4 overflow-y-auto px-space-6 py-space-4">
        <div className="flex items-start gap-space-3">
          <div className="flex-1">
            <h2 className="text-ui-heading">Jobs</h2>
            <p className="text-ink-2">Work Tandem Bot starts on a schedule. Results come to you in its chat.</p>
          </div>
          <button type="button" onClick={() => setAdding(true)} className="flex h-[32px] items-center gap-space-1 rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
            <Plus size={14} aria-hidden="true" />
            New job
          </button>
        </div>
        {jobs.length === 0 && <p className="text-ink-2">No jobs yet. A job runs while Tandem is open; one that came due while it was closed runs once when it opens.</p>}
        <ul className="flex flex-col gap-space-1">
          {jobs.map((each) => {
            const { text, tone } = status(each);
            return (
              <li key={each.id}>
                <button
                  type="button"
                  aria-pressed={each.id === picked}
                  onClick={() => setPicked(each.id)}
                  className={`flex w-full items-center gap-space-3 rounded-radius-ml px-space-3 py-space-3 text-left ${each.id === picked ? "bg-accent-bg" : "hover:bg-bg"}`}
                >
                  <CalendarClock size={16} className="shrink-0 text-ink-2" aria-hidden="true" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-ui-strong">{each.name}</span>
                    <span className="truncate text-ui-meta text-ink-2">
                      {each.summary} · {named(each.projectId)} · This Mac
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-radius-full px-space-2 text-ui-meta ${tone}`}>{text}</span>
                  <span aria-hidden="true" className={`flex h-[18px] w-[30px] shrink-0 items-center rounded-radius-full px-[2px] ${each.enabled ? "justify-end bg-primary" : "justify-start bg-control-off"}`}>
                    <span className={`size-[14px] rounded-radius-full ${each.enabled ? "bg-on-primary" : "bg-knob"}`} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      {job && (
        <Detail
          job={job}
          places={places}
          onClose={() => setPicked(null)}
          onSave={(change) => void client.saveJob(job.id, change).then(load, onError)}
          onRun={() => void client.runJob(job.id).then(load, onError)}
          onRemove={() => void client.removeJob(job.id).then(() => (setPicked(null), load()), onError)}
        />
      )}
      {adding && <NewJob client={client} places={places} onClose={() => setAdding(false)} onAdded={(added) => (setPicked(added.id), load())} onError={onError} />}
    </div>
  );
}
