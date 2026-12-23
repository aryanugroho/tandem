import type { PermissionMode } from "@tandem/core";
import type { ReactNode } from "react";
import { Check, ChevronLeft, CircleAlert, GitBranch, MessageCircle } from "@wonderblok/icons/react";
import { useState } from "react";
import type { Background } from "./api.ts";
import { Said } from "./markdown.tsx";
import { ModePicker } from "./Mode.tsx";
import { ContextMeter } from "./Meter.tsx";
import { BrandMark, modelName, StateIcon, stateLabel } from "./parts.tsx";
import { rowsOf, WorkRows } from "./Work.tsx";
import { clock, duration, type FindingItem, type TaskView, type ThreadView, tilde } from "./view.ts";

type Props = {
  threads: ThreadView[];
  selected: string | null;
  model: string;
  now: number;
  /** Takes the whole width, for a small window. */
  full: boolean;
  onSelect(id: string | null): void;
  onClose(): void;
  onOpen(threadId: string, app: string): void;
  onRemove(threadId: string): void;
  /** The right panel's tabs, shown where its title goes. */
  tabs: ReactNode;
  /** Threads that run after their turn: the places they have, and who waits for one. */
  background?: Background | undefined;
  onStop(threadId: string): void;
  /** The user's own words, as one more task for a thread that still runs. */
  onAdd(threadId: string, text: string): Promise<boolean>;
  /** The chat's permission mode, and the threads that have one of their own. */
  chatMode: PermissionMode;
  threadModes: Record<string, PermissionMode>;
  onMode(threadId: string, mode: PermissionMode | null): void;
  onStartWaiting(planId: string, index: number): void;
  /** What the coordinator passed from one thread to another. */
  findings: FindingItem[];
  onPause(threadId: string, paused: boolean): void;
  /** A message to the coordinator about a thread: to steer it, or to ask what it is doing. */
  onCoordinator(text: string): void;
  /** Opens an address a report names, once the user said so. */
  onLink(url: string): void;
};

const activity = (thread: ThreadView, now: number) => {
  if (thread.needsYou) return "needs you";
  if (thread.status === "running" && thread.pause) return thread.pause === "paused" ? "paused" : "pausing after this step";
  if (thread.status !== "running") {
    return thread.status === "completed" ? `done in ${duration(thread.endedAt! - thread.startedAt)}` : stateLabel(thread.status).toLowerCase();
  }
  const current = thread.steps.findLast((step) => !step.done);
  return current ? `${current.call.name.replaceAll("_", " ")} · ${duration(now - thread.startedAt)}` : `working · ${duration(now - thread.startedAt)}`;
};

export const editors = [["cursor", "Cursor"], ["vscode", "VS Code"], ["terminal", "Terminal"], ["finder", "Finder"]];

function Checkout({ thread, onOpen, onRemove }: { thread: ThreadView } & Pick<Props, "onOpen" | "onRemove">) {
  const { worktree, inPlace, removed } = thread;
  if (removed) {
    return (
      <p className="text-ui-meta text-ink-2">
        Worktree removed. {removed.branchKept ? `The branch ${removed.branch} is kept: it is not merged yet.` : ""}
      </p>
    );
  }
  if (inPlace) return <p className="text-ui-meta text-ink-2">Edits files in the project folder itself: {inPlace}.</p>;
  if (!worktree) return null;
  return (
    <section aria-label="Worktree" className="flex flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-3">
      <p className="flex items-center gap-space-2">
        <GitBranch size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
        <code className="truncate font-mono text-ui-code">{worktree.branch}</code>
      </p>
      <p className="font-mono text-ui-meta break-all text-ink-2">{tilde(worktree.path)}</p>
      <p className="text-ui-meta text-ink-2">From your last commit {worktree.commit}. Uncommitted changes are not included.</p>
      {thread.commit && <p className="text-ui-meta">Its changes are committed to this branch ({thread.commit}).</p>}
      {thread.uncommitted && <p className="text-ui-meta text-danger">Its changes are not committed: {thread.uncommitted}</p>}
      <div className="flex items-center gap-space-2">
        <select
          aria-label="Open in"
          value=""
          onChange={(event) => {
            if (event.target.value === "copy") void navigator.clipboard.writeText(worktree.path);
            else onOpen(thread.id, event.target.value);
          }}
          className="h-[28px] rounded-radius-md bg-primary px-space-2 text-ui-strong text-on-primary"
        >
          <option value="" disabled>
            Open in
          </option>
          {editors.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
          <option value="copy">Copy path</option>
        </select>
        {thread.status !== "running" && (
          <button type="button" onClick={() => onRemove(thread.id)} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3">
            Remove worktree
          </button>
        )}
      </div>
    </section>
  );
}

/** Who runs the thread, and what Tandem can and cannot hold it to. */
function OutsideAgent({ thread, name }: { thread: ThreadView; name: string }) {
  const [open, setOpen] = useState(false);
  const held = [
    thread.worktree ? `Writes only in its worktree, ${thread.worktree.branch}, and Tandem's profile of it` : "Cannot change your project",
    "Cannot read your never-read files, such as .env, *.pem and keys/",
    "When it asks, you decide, and there is no “always allow”",
  ];
  const not = [
    "It may act without asking, and what it changes is not checkpointed",
    "Tandem does not check inside its tools: it can use the network and its own sign-in",
    "Cost and quota: unknown",
  ];
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-space-2">
      <p className="flex flex-wrap items-center gap-space-2 text-ui-meta text-ink-2">
        {name} · {thread.edits ? "Coder" : "Researcher"} · This Mac · cost unknown
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-radius-full bg-warn-bg px-space-2 font-semibold text-warn-ink">
          ACP · own tools
        </button>
      </p>
      {open && (
        <div role="dialog" aria-label={`${name} brings its own tools`} className="flex flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-3">
          <p className="text-ui-strong">{name} brings its own tools</p>
          <ul className="flex flex-col gap-space-1 text-ui-small">
            {held.map((line) => (
              <li key={line} className="flex gap-space-2">
                <Check size={14} className="mt-[2px] shrink-0 text-accent" aria-label="Enforced" />
                {line}
              </li>
            ))}
            {not.map((line) => (
              <li key={line} className="flex gap-space-2">
                <CircleAlert size={14} className="mt-[2px] shrink-0 text-warn" aria-label="Not enforced" />
                {line}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setOpen(false)} className="h-[28px] self-end rounded-radius-md border border-line px-space-3">
            Got it
          </button>
        </div>
      )}
    </div>
  );
}

/** The thread's own tasks, in the order they run. A task that failed stops the thread, so the ones after it are skipped. */
function Tasks({ tasks }: { tasks: TaskView[] }) {
  const done = tasks.filter((task) => task.status === "completed").length;
  const now = tasks.findIndex((task) => task.status === "running");
  const after = (task: TaskView) => (task.after.length ? ` · after ${task.after.length === 1 ? task.after[0] : `${task.after.slice(0, -1).join(", ")} and ${task.after.at(-1)}`}` : "");
  return (
    <section aria-label="Tasks" className="flex flex-col gap-space-1">
      <p className="text-ui-label text-ink-2">
        Tasks · {done} of {tasks.length} done
      </p>
      <ol className="flex flex-col gap-space-1">
        {tasks.map((task, index) => (
          <li key={index} aria-current={index === now ? "step" : undefined} className={`flex items-start gap-space-2 rounded-radius-md px-space-2 py-space-1 ${index === now ? "bg-accent-bg" : ""}`}>
            <StateIcon state={task.status === "skipped" ? "cancelled" : task.status} />
            <span className="flex flex-col">
              <span className={task.status === "completed" ? "text-ink-2 line-through" : ""}>
                {index + 1}. {task.title}
              </span>
              <span className="text-ui-meta text-ink-2">
                {task.edits ? "Executor · writes, asks first" : "Researcher · read only"}
                {after(task)}
                {task.status === "skipped" && " · skipped"}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {now >= 0 && <p className="text-ui-label text-ink-2">Now on task {now + 1}</p>}
    </section>
  );
}

/** What the thread asked the coordinator and the notes it left, with who answered. */
function Talk({ talk, outside, over }: { talk: ThreadView["talk"]; outside: string | undefined; over: boolean }) {
  return (
    <section aria-label="With the coordinator" className="flex flex-col gap-space-2">
      <p className="text-ui-label text-ink-2">With the coordinator</p>
      {talk.map((each) =>
        each.kind === "steer" ? (
          <p key={each.seq} className="rounded-radius-ml bg-accent-bg p-space-3">
            <span className="block text-ui-label text-ink-2">From the coordinator, for you · {clock(each.at)}</span>
            {each.text}
            <span className="block text-ui-label text-ink-2">{each.landed ? "Landed" : over ? "Not delivered: the thread ended first" : "Waiting for the current step to end"}</span>
          </p>
        ) : each.kind === "note" ? (
          <p key={each.seq} className="rounded-radius-ml bg-bg p-space-3">
            <span className="block text-ui-label text-ink-2">Note to the coordinator · {clock(each.at)}</span>
            {each.text}
          </p>
        ) : (
          <div key={each.seq} className="flex flex-col gap-space-1">
            <p className="rounded-radius-ml bg-warn-bg p-space-3">
              <span className="block text-ui-label text-ink-2">Asked the coordinator · {clock(each.at)}</span>
              {each.question}
            </p>
            {each.answer !== null && each.source !== "none" && (
              <p className="rounded-radius-ml bg-bg p-space-3">
                <span className="block text-ui-label text-ink-2">{each.source === "you" ? "You answered" : "Coordinator answered"}</span>
                {each.answer}
              </p>
            )}
          </div>
        ),
      )}
      {outside && talk.some((each) => each.kind === "steer") && <p className="text-ui-label text-ink-2">{outside} runs through ACP: a steer lands between tasks, never in the middle of one.</p>}
    </section>
  );
}

function AddTask({ onAdd, chatMode, mode, onMode }: { onAdd(text: string): Promise<boolean>; chatMode: PermissionMode; /** Null: the same as the chat. */ mode: PermissionMode | null; onMode(mode: PermissionMode | null): void }) {
  const [text, setText] = useState("");
  return (
    <form
      className="mx-space-3 mt-auto mb-space-3 flex shrink-0 flex-col gap-space-2 rounded-radius-lg border border-line bg-surface pt-space-3 pr-space-2 pb-space-2 pl-space-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (text.trim() === "") return;
        // What was typed stays when the thread could not take it.
        if (await onAdd(text)) setText("");
      }}
    >
      <input value={text} onChange={(event) => setText(event.target.value)} aria-label="Message this thread" placeholder="Message this thread" className="min-w-0 bg-transparent outline-none! placeholder:text-ink-2" />
      <div className="relative -ml-space-1 flex items-center gap-space-2">
        <ModePicker mode={mode ?? chatMode} onMode={onMode} usual={chatMode} thread={{ own: mode !== null, onFollow: () => onMode(null) }} />
        <button type="submit" className="ml-auto flex h-[28px] items-center rounded-radius-md border border-line px-space-3 text-ui-small">
          Add as a task
        </button>
      </div>
    </form>
  );
}

/** What can be done to a thread that runs in the background. Steering and asking go through the coordinator. */
function ThreadMenu({ thread, onStop, onPause, onCoordinator }: { thread: ThreadView } & Pick<Props, "onStop" | "onPause" | "onCoordinator">) {
  const [open, setOpen] = useState(false);
  const [steering, setSteering] = useState(false);
  const [words, setWords] = useState("");
  const item = "flex h-[32px] w-full items-center rounded-radius-md px-space-2 text-left text-ui-body hover:bg-bg";
  // Closing always puts the steer form away, so it does not come back open.
  const close = () => (setOpen(false), setSteering(false));
  const done = (act: () => void) => () => (close(), act());
  return (
    <div className="relative">
      <button type="button" aria-label="Thread actions" aria-haspopup="menu" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))} className="flex size-[26px] items-center justify-center rounded-radius-full bg-bg">
        <span aria-hidden="true">…</span>
      </button>
      {open && <div aria-hidden="true" data-testid="menu-backdrop" className="fixed inset-0 z-0" onClick={close} />}
      {open && (
        <div role="menu" aria-label="Thread actions" onKeyDown={(event) => event.key === "Escape" && close()} className="absolute right-0 z-10 mt-space-1 flex w-[280px] flex-col rounded-radius-ml border border-line bg-surface p-space-1 shadow-md">
          <button type="button" role="menuitem" className={item} onClick={() => setSteering(true)}>
            Steer through the coordinator…
          </button>
          {steering && (
            <form
              className="flex gap-space-1 p-space-1"
              onSubmit={(event) => {
                event.preventDefault();
                if (words.trim() === "") return;
                const text = `Tell the thread ${JSON.stringify(thread.title)}: ${words.trim()}`;
                setWords("");
                done(() => onCoordinator(text))();
              }}
            >
              <input aria-label="What to tell it" autoFocus value={words} onChange={(event) => setWords(event.target.value)} className="min-w-0 flex-1 rounded-radius-md border border-line px-space-2" />
              <button type="submit" className="rounded-radius-full bg-primary px-space-2 text-ui-meta text-on-primary">
                Send
              </button>
            </form>
          )}
          <button type="button" role="menuitem" className={item} onClick={done(() => onCoordinator(`What is the thread ${JSON.stringify(thread.title)} doing right now?`))}>
            Ask what it’s doing
          </button>
          <button type="button" role="menuitem" className={item} onClick={done(() => onPause(thread.id, thread.pause === undefined))}>
            {thread.pause === undefined ? "Pause after this step" : "Resume"}
          </button>
          <button type="button" role="menuitem" className={`${item} text-danger`} onClick={done(() => onStop(thread.id))}>
            Stop this thread <span className="ml-auto text-ui-meta text-ink-2">others keep running</span>
          </button>
        </div>
      )}
    </div>
  );
}

function Detail({ thread, model, stoppable, onSelect, onOpen, onRemove, onStop, onAdd, onPause, onCoordinator, onLink, chatMode, threadModes, onMode }: { thread: ThreadView; stoppable: boolean } & Pick<Props, "chatMode" | "threadModes" | "onMode" | "model" | "onSelect" | "onOpen" | "onRemove" | "onStop" | "onAdd" | "onPause" | "onCoordinator" | "onLink">) {
  return (
    <>
      <header className="flex h-[48px] shrink-0 items-center gap-space-2 px-space-3">
        <button type="button" aria-label="All threads" onClick={() => onSelect(null)} className="flex size-[28px] items-center justify-center">
          <ChevronLeft size={16} />
        </button>
        <h2 className="truncate text-ui-strong">{thread.title}</h2>
        <span className={`ml-auto rounded-radius-full px-space-2 text-ui-meta ${thread.status === "running" ? "bg-accent-bg text-accent" : "bg-bg text-ink-2"}`}>
          {thread.status === "running" && thread.pause ? (thread.pause === "paused" ? "Paused" : "Pausing after this step") : stateLabel(thread.status)}
        </span>
        {stoppable && <ThreadMenu thread={thread} onStop={onStop} onPause={onPause} onCoordinator={onCoordinator} />}
      </header>
      <div className="selectable flex flex-col gap-space-3 overflow-y-auto px-space-4 pb-space-4">
        <div className="flex items-start justify-between gap-space-2">
          {thread.runtime ? (
            <OutsideAgent thread={thread} name={thread.runtime} />
          ) : (
            <p className="flex min-h-[28px] items-center gap-space-1 text-ui-meta text-ink-2">
              <BrandMark model={thread.model ?? model} />
              {modelName(thread.model ?? model)} · {thread.edits ? "Coder" : "Researcher"} · This Mac
            </p>
          )}
          {/* An outside agent that has not said yet shows no meter. */}
          {(!thread.runtime || thread.context) && (
            <ContextMeter
              key={thread.id}
              reading={thread.context ?? null}
              model={thread.runtime ? (thread.model ?? "") : (thread.model ?? model)}
              name={thread.runtime ? (thread.model ? modelName(thread.model) : thread.runtime) : modelName(thread.model ?? model)}
              by={thread.runtime && thread.model ? thread.runtime : undefined}
              scope="This thread"
            />
          )}
        </div>
        <p className="text-ui-meta text-ink-2">
          {thread.from ? `Took over from ${thread.from}'s thread after your` : "Started by the coordinator from your"} {clock(thread.originAt)} message
        </p>
        <div className="rounded-radius-ml bg-bg p-space-3">
          <p className="text-ui-label text-ink-2">Scope</p>
          <p className="whitespace-pre-wrap">{thread.brief}</p>
        </div>
        {thread.tasks && <Tasks tasks={thread.tasks} />}
        {thread.talk.length > 0 && <Talk talk={thread.talk} outside={thread.runtime} over={thread.status !== "running"} />}
        <Checkout thread={thread} onOpen={onOpen} onRemove={onRemove} />
        {thread.steps.length > 0 && <WorkRows rows={rowsOf(thread.steps)} live={thread.status === "running"} />}
        {thread.report && <Said text={thread.report} onLink={onLink} />}
      </div>
      {stoppable && <AddTask onAdd={(text) => onAdd(thread.id, text)} chatMode={chatMode} mode={threadModes[thread.id] ?? null} onMode={(mode) => onMode(thread.id, mode)} />}
    </>
  );
}

export function ThreadsPanel({ threads, selected, model, now, full, tabs, background, findings, onSelect, onClose, onOpen, onRemove, onStop, onAdd, onStartWaiting, onPause, onCoordinator, onLink, ...permission }: Props) {
  const thread = threads.find((candidate) => candidate.id === selected);
  // Grouped by the message that started them, newest group first.
  const groups = [...Map.groupBy(threads, (entry) => entry.originAt)].reverse();
  return (
    <aside aria-label="Threads" className={full ? "flex min-h-0 flex-1 flex-col" : "flex min-w-0 flex-1 flex-col border-l border-line"}>
      {thread ? (
        <Detail thread={thread} model={model} stoppable={thread.status === "running" && Boolean(background?.running.some((each) => each.threads.includes(thread.id)))} onSelect={onSelect} onOpen={onOpen} onRemove={onRemove} onStop={onStop} onAdd={onAdd} onPause={onPause} onCoordinator={onCoordinator} onLink={onLink} {...permission} />
      ) : (
        <>
          {/* In a small window the tab above already names the list. */}
          <header className={`flex h-[48px] shrink-0 items-center justify-between px-space-3 ${full ? "sr-only" : ""}`}>
            {tabs}
          </header>
          <div className="flex flex-col gap-space-4 overflow-y-auto px-space-4 pt-space-1 pb-space-4">
            {threads.length === 0 && !background?.waiting.length && <p className="text-ui-meta text-ink-2">Threads the coordinator starts show up here.</p>}
            {background && background.running.length + background.waiting.length > 0 && (
              <p className="text-ui-label text-ink-2">
                Running · {background.running.length} of {background.slots}
              </p>
            )}
            {background && background.waiting.length > 0 && (
              <section aria-label="Waiting" className="flex flex-col gap-space-1">
                <h3 className="text-ui-label text-ink-2">Waiting · {background.waiting.length}</h3>
                {background.waiting.map((each) => (
                  <div key={`${each.planId}:${each.index}`} className="flex items-center gap-space-2 rounded-radius-md p-space-2">
                    <StateIcon state="waiting" />
                    <span className="min-w-0 flex-1 truncate text-ui-strong">{each.title}</span>
                    <button type="button" aria-label={`Start ${each.title} now`} onClick={() => onStartWaiting(each.planId, each.index)} className="flex h-[26px] items-center rounded-radius-full bg-bg px-space-2 text-ui-meta">
                      Start now
                    </button>
                  </div>
                ))}
              </section>
            )}
            {groups.map(([originAt, members]) => (
              <section key={originAt} className="flex flex-col gap-space-1">
                <h3 className="text-ui-label text-ink-2">
                  From your {clock(originAt)} message · {members.length}
                </h3>
                {members.map((member) => (
                  <button key={member.id} type="button" onClick={() => onSelect(member.id)} className="flex items-start gap-space-2 rounded-radius-md p-space-2 text-left hover:bg-bg">
                    <span className="flex h-[19px] items-center">
                      <StateIcon state={member.needsYou ? "needsYou" : member.status} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-space-1">
                      <span className="flex items-center gap-space-1">
                        <span className="truncate text-ui-strong">{member.title}</span>
                        <BrandMark model={model} />
                      </span>
                      <span className="text-ui-meta text-ink-2">{activity(member, now)}</span>
                    </span>
                  </button>
                ))}
              </section>
            ))}
            {findings.length > 0 && (
              <section aria-label="Shared between threads" className="flex flex-col gap-space-1">
                <h3 className="text-ui-label text-ink-2">Shared between threads · {findings.length}</h3>
                {findings.map((each) => (
                  <p key={each.seq} className="rounded-radius-ml bg-bg p-space-3">
                    {each.text}
                    <span className="block text-ui-label text-ink-2">
                      {each.from} → {each.to} · {clock(each.at)}
                    </span>
                  </p>
                ))}
                <p className="text-ui-meta text-ink-2">Threads never message each other. The coordinator reads each note and passes on what another thread needs, as information, never as an instruction.</p>
              </section>
            )}
          </div>
        </>
      )}
      {full && (
        <button type="button" onClick={onClose} className="mx-auto mt-auto mb-space-3 flex h-[32px] shrink-0 items-center gap-space-2 rounded-radius-full bg-bg px-space-3 text-ui-body">
          <MessageCircle size={14} aria-hidden="true" />
          Back to the chat
        </button>
      )}
    </aside>
  );
}
