import type { Home } from "@tandem/core";
import type { Project } from "@tandem/store";
import { CircleAlert, MessageCircle, SquarePen } from "@wonderblok/icons/react";
import { useState } from "react";
import type { InboxCard, JobView } from "./api.ts";
import { StateIcon, stateLabel } from "./parts.tsx";
import { InboxCards } from "./Watching.tsx";
import { ago, clock, type ThreadState } from "./view.ts";
import { Companion } from "./Companion.tsx";

type Props = {
  home: Home;
  projects: Project[];
  /** When this window was last left, if ever. */
  leftAt: number | null;
  /** How full the plan window of an outside agent is, when one has said. */
  quota: string;
  onNewChat(): void;
  onOpen(sessionId: string, projectId: string | null, threadId: string | null): void;
  onAllow(approvalId: string): void;
  /** What Tandem Bot's watches found, and the jobs it has left to run today. */
  news: InboxCard[];
  jobsToday: JobView[];
  onBot(): void;
  onShow(url: string): void;
  onDismiss(card: InboxCard): void;
};

export const greeting = (hour: number) => (hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening");

const card = "rounded-radius-ml border border-line bg-surface";
const button = "h-[28px] shrink-0 rounded-radius-md px-space-3 text-ui-strong";

export function HomeScreen({ home, projects, leftAt, quota, onNewChat, onOpen, onAllow, news, jobsToday, onBot, onShow, onDismiss }: Props) {
  const [filter, setFilter] = useState<string | null>(null);
  const now = Date.now();
  const nameOf = (id: string | null) => projects.find((project) => project.id === id)?.name ?? "No project";
  const finished = leftAt === null ? 0 : home.threads.filter((thread) => thread.status === "completed" && thread.at > leftAt).length;
  const since = [
    leftAt !== null && `Since you left at ${clock(leftAt)}`,
    finished > 0 && `${finished} ${finished === 1 ? "thread" : "threads"} finished`,
    quota,
  ].filter(Boolean);
  const good = `good ${greeting(new Date(now).getHours())}`;
  const timeline = home.threads.filter((thread) => filter === null || thread.projectId === filter).slice(0, 10);
  const inTimeline = projects.filter((project) => home.threads.some((thread) => thread.projectId === project.id));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-space-6 pb-space-7">
      <div className="mx-auto flex max-w-[1100px] flex-wrap items-start gap-space-6 pt-space-4">
        <div className="flex min-w-[320px] flex-[3] flex-col gap-space-6">
          <div className="flex flex-wrap items-center gap-space-3">
            <Companion size={56} motion="hi" playful />
            <div className="min-w-0 flex-1">
              <h2 className="text-ui-heading">{home.name ? `Hi ${home.name}, ${good}` : good.replace("good", "Good")}</h2>
              {since.length > 0 && <p className="text-ui-meta text-ink-2">{since.join(" · ")}</p>}
            </div>
            <button type="button" onClick={onNewChat} className={`${button} flex h-[32px] items-center gap-space-2 bg-primary text-on-primary`}>
              <SquarePen size={14} aria-hidden="true" />
              New chat
              <kbd className="font-sans text-ui-meta font-normal" aria-hidden="true">⌘N</kbd>
            </button>
          </div>

          {home.needs.length > 0 ? (
            <section aria-label="Needs you" className="flex flex-col gap-space-2">
              <h3 className="text-ui-strong">
                Needs you <span className="text-ui-meta text-ink-2">{home.needs.length}</span>
              </h3>
              {home.needs.map((need) => (
                <div key={need.id} className={`${card} flex flex-wrap items-center gap-space-3 px-space-4 py-space-3`}>
                  <CircleAlert size={16} className="shrink-0 text-warn" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="text-ui-strong break-words">{need.title}</p>
                    {need.command && <code className="selectable block font-mono text-ui-code break-all">{need.command}</code>}
                    <p className="text-ui-meta text-ink-2">{need.reason}</p>
                  </div>
                  {need.command && (
                    <button type="button" onClick={() => onAllow(need.id)} className={`${button} border border-line`}>
                      Allow once
                    </button>
                  )}
                  <button type="button" onClick={() => onOpen(need.sessionId, need.projectId, need.threadId)} className={button}>
                    Review
                  </button>
                </div>
              ))}
            </section>
          ) : (
            <div className={`${card} flex flex-col items-center gap-space-1 px-space-4 py-space-5 text-center`}>
              <h3 className="text-ui-strong">All caught up</h3>
              <p className="text-ink-2">Nothing needs you.</p>
            </div>
          )}

          {news.length > 0 && (
            <section aria-label="From Tandem Bot" className={`${card} flex flex-col px-space-4 py-space-2`}>
              <h3 className="flex items-center pt-space-2 text-ui-strong">
                <span className="flex-1">From Tandem Bot</span>
                <button type="button" onClick={onBot} className="h-[28px] px-space-2 text-ui-strong">
                  Open Tandem Bot
                </button>
              </h3>
              <InboxCards cards={news.slice(0, 3)} places={projects} onShow={onShow} onDismiss={onDismiss} />
            </section>
          )}

          {jobsToday.length > 0 && (
            <section aria-label="Jobs today" className="flex flex-col gap-space-1">
              <h3 className="text-ui-strong">Jobs today</h3>
              {jobsToday.map((job) => (
                <p key={job.id} className="flex items-center gap-space-2 text-ink-2">
                  <span className="flex-1 truncate text-ink">{job.name}</span>
                  {clock(job.next!)}
                </p>
              ))}
            </section>
          )}

          {home.chats.length > 0 && (
            <section aria-label="Recent" className="flex flex-col gap-space-2">
              <h3 className="text-ui-strong">Recent</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-space-3">
                {home.chats.map((chat) => (
                  <button key={chat.sessionId} type="button" onClick={() => onOpen(chat.sessionId, chat.projectId, null)} className={`${card} flex min-w-0 flex-col gap-space-2 p-space-4 text-left`}>
                    <MessageCircle size={16} className="text-ink-2" aria-hidden="true" />
                    <span className="w-full truncate text-ui-strong">{chat.title}</span>
                    <span className="w-full truncate text-ui-meta text-ink-2">
                      {nameOf(chat.projectId)} · {ago(chat.at, now)}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {home.threads.length > 0 && (
            <section aria-label="Timeline" className="flex flex-col gap-space-2">
              <h3 className="text-ui-strong">Timeline</h3>
              <div role="group" aria-label="Project" className="flex flex-wrap gap-space-1">
                {[{ id: null, name: "All projects" }, ...inTimeline].map((project) => (
                  <button
                    key={project.id ?? "all"}
                    type="button"
                    aria-pressed={filter === project.id}
                    onClick={() => setFilter(project.id)}
                    className={`h-[28px] rounded-radius-md px-space-3 ${filter === project.id ? "bg-bg font-semibold" : "text-ink-2"}`}
                  >
                    {project.name}
                  </button>
                ))}
              </div>
              {timeline.map((thread) => (
                <button key={thread.id} type="button" onClick={() => onOpen(thread.sessionId, thread.projectId, thread.id)} className="flex min-w-0 items-start gap-space-2 rounded-radius-md px-space-2 py-space-2 text-left">
                  <StateIcon state={thread.status as ThreadState} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui-strong">{thread.title}</span>
                    <span className="block text-ui-meta text-ink-2">
                      {stateLabel(thread.status as ThreadState)} · {nameOf(thread.projectId)}
                    </span>
                  </span>
                  <span className="shrink-0 text-ui-meta text-ink-2">{ago(thread.at, now)}</span>
                </button>
              ))}
            </section>
          )}
        </div>

        <section aria-label="Running now" className="flex min-w-[260px] flex-1 flex-col gap-space-2">
          <h3 className="text-ui-strong">
            Running now <span className="text-ui-meta text-ink-2">{home.running.length}</span>
          </h3>
          <div className={`${card} flex flex-col p-space-2`}>
            {home.running.length === 0 && <p className="p-space-2 text-ink-2">Nothing is running.</p>}
            {home.running.map((run) => (
              <button key={`${run.sessionId} ${run.threadId}`} type="button" onClick={() => onOpen(run.sessionId, run.projectId, run.threadId)} className="flex min-w-0 items-start gap-space-2 rounded-radius-md p-space-2 text-left">
                <StateIcon state={run.waiting ? "needsYou" : "running"} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ui-strong">{run.title}</span>
                  <span className="block truncate text-ui-meta text-ink-2">{run.step}</span>
                </span>
                <span className="shrink-0 text-ui-meta text-ink-2">{ago(run.startedAt, now)}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
