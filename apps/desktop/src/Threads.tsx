import type { ReactNode } from "react";
import { Check, ChevronLeft, CircleAlert, GitBranch, MessageCircle, X } from "@wonderblok/icons/react";
import { useState } from "react";
import type { Background } from "./api.ts";
import { BrandMark, modelName, StateIcon, StepRow, stateLabel } from "./parts.tsx";
import { clock, duration, type TaskView, type ThreadView, tilde } from "./view.ts";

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
  onStartWaiting(planId: string, index: number): void;
};

const activity = (thread: ThreadView, now: number) => {
  if (thread.needsYou) return "needs you";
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
    <section aria-label="Worktree" className="flex flex-col gap-space-2 rounded-radius-ml border border-line p-space-3">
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
          className="h-[26px] rounded-radius-md bg-primary px-space-2 text-ui-strong text-on-primary"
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
          <button type="button" onClick={() => onRemove(thread.id)} className="h-[26px] rounded-radius-md border border-line bg-surface px-space-3">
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
    <div className="flex flex-col gap-space-2">
      <p className="flex flex-wrap items-center gap-space-2 text-ui-meta text-ink-2">
        {name} · {thread.edits ? "Coder" : "Researcher"} · This Mac · cost unknown
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-radius-full bg-warn-bg px-space-2 font-semibold text-warn">
          ACP · own tools
        </button>
      </p>
      {open && (
        <div role="dialog" aria-label={`${name} brings its own tools`} className="flex flex-col gap-space-2 rounded-radius-ml border border-line p-space-3">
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
          <button type="button" onClick={() => setOpen(false)} className="h-[26px] self-end rounded-radius-md border border-line px-space-3">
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
function Talk({ talk, outside }: { talk: ThreadView["talk"]; outside: string | undefined }) {
  return (
    <section aria-label="With the coordinator" className="flex flex-col gap-space-2">
      <p className="text-ui-label text-ink-2">With the coordinator</p>
      {talk.map((each) =>
        each.kind === "steer" ? (
          <p key={each.seq} className="rounded-radius-ml bg-accent-bg p-space-3">
            <span className="block text-ui-label text-ink-2">From the coordinator, for you · {clock(each.at)}</span>
            {each.text}
            <span className="block text-ui-label text-ink-2">{each.landed ? "Landed" : "Waiting for the current step to end"}</span>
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

function AddTask({ onAdd }: { onAdd(text: string): Promise<boolean> }) {
  const [text, setText] = useState("");
  return (
    <form
      className="flex shrink-0 items-center gap-space-2 border-t border-line px-space-3 py-space-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (text.trim() === "") return;
        // What was typed stays when the thread could not take it.
        if (await onAdd(text)) setText("");
      }}
    >
      <input value={text} onChange={(event) => setText(event.target.value)} aria-label="Message this thread" placeholder="Message this thread" className="min-w-0 flex-1 rounded-radius-full bg-bg px-space-3 py-space-1 text-ui-meta" />
      <button type="submit" className="flex h-[26px] items-center rounded-radius-full bg-bg px-space-2 text-ui-meta">
        Add as a task
      </button>
    </form>
  );
}

function Detail({ thread, model, stoppable, onSelect, onOpen, onRemove, onStop, onAdd }: { thread: ThreadView; stoppable: boolean } & Pick<Props, "model" | "onSelect" | "onOpen" | "onRemove" | "onStop" | "onAdd">) {
  return (
    <>
      <header className="flex h-[48px] shrink-0 items-center gap-space-2 px-space-3">
        <button type="button" aria-label="All threads" onClick={() => onSelect(null)} className="flex size-[26px] items-center justify-center">
          <ChevronLeft size={16} />
        </button>
        <h2 className="truncate text-ui-strong">{thread.title}</h2>
        <span className={`ml-auto rounded-radius-full px-space-2 text-ui-meta ${thread.status === "running" ? "bg-accent-bg text-accent" : "bg-bg text-ink-2"}`}>
          {stateLabel(thread.status)}
        </span>
        {stoppable && (
          <button type="button" onClick={() => onStop(thread.id)} className="flex h-[26px] items-center rounded-radius-full bg-bg px-space-2 text-ui-meta">
            Stop this thread
          </button>
        )}
      </header>
      <div className="selectable flex flex-col gap-space-3 overflow-y-auto px-space-4 pb-space-4">
        {thread.runtime ? (
          <OutsideAgent thread={thread} name={thread.runtime} />
        ) : (
          <p className="flex items-center gap-space-1 text-ui-meta text-ink-2">
            <BrandMark model={thread.model ?? model} />
            {modelName(thread.model ?? model)} · {thread.edits ? "Coder" : "Researcher"} · This Mac
          </p>
        )}
        <p className="text-ui-meta text-ink-2">
          {thread.from ? `Took over from ${thread.from}'s thread after your` : "Started by the coordinator from your"} {clock(thread.originAt)} message
        </p>
        <div className="rounded-radius-ml bg-bg p-space-3">
          <p className="text-ui-label text-ink-2">Scope</p>
          <p className="whitespace-pre-wrap">{thread.brief}</p>
        </div>
        {thread.tasks && <Tasks tasks={thread.tasks} />}
        {thread.talk.length > 0 && <Talk talk={thread.talk} outside={thread.runtime} />}
        <Checkout thread={thread} onOpen={onOpen} onRemove={onRemove} />
        <ul className="flex flex-col gap-space-1">
          {thread.steps.map((step) => (
            <li key={step.call.id}>
              <StepRow step={step} />
            </li>
          ))}
        </ul>
        {thread.report && <p className="whitespace-pre-wrap">{thread.report}</p>}
      </div>
      {stoppable && <AddTask onAdd={(text) => onAdd(thread.id, text)} />}
    </>
  );
}

export function ThreadsPanel({ threads, selected, model, now, full, tabs, background, onSelect, onClose, onOpen, onRemove, onStop, onAdd, onStartWaiting }: Props) {
  const thread = threads.find((candidate) => candidate.id === selected);
  // Grouped by the message that started them, newest group first.
  const groups = [...Map.groupBy(threads, (entry) => entry.originAt)].reverse();
  return (
    <aside aria-label="Threads" className={full ? "flex min-h-0 flex-1 flex-col" : "flex w-[400px] shrink-0 flex-col border-l border-line"}>
      {thread ? (
        <Detail thread={thread} model={model} stoppable={thread.status === "running" && Boolean(background?.running.some((each) => each.threads.includes(thread.id)))} onSelect={onSelect} onOpen={onOpen} onRemove={onRemove} onStop={onStop} onAdd={onAdd} />
      ) : (
        <>
          {/* In a small window the tab above already names the list. */}
          <header className={`flex h-[48px] shrink-0 items-center justify-between px-space-3 ${full ? "sr-only" : ""}`}>
            {tabs}
            {!full && (
              <button type="button" aria-label="Close threads" onClick={onClose} className="flex size-[26px] items-center justify-center">
                <X size={16} />
              </button>
            )}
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
