import { type Answer, type Artifact, goalSettled, heldBack, type PlanCard } from "@tandem/core";
import { Copy, FileText, ListTodo, Lock, Plug, ScrollText, SquarePen } from "@wonderblok/icons/react";
import { Fragment, useState } from "react";
import type { Client, RuntimeChoice } from "./api.ts";
import { Approval } from "./Approval.tsx";
import { windowKinds } from "./windows.ts";
import { Ask } from "./Ask.tsx";
import { SentChip } from "./Attachments.tsx";
import { ChangesCard } from "./Changes.tsx";
import { Comparison } from "./Comparison.tsx";
import { VerifierAsk, VerifierCard } from "./Verifier.tsx";
import { HeldCard } from "./HeldCard.tsx";
import { Pictures } from "./Pictures.tsx";
import { Clip } from "./Clip.tsx";
import { Recording } from "./Recording.tsx";
import { QuotaCard } from "./QuotaCard.tsx";
import { BrandMark, mcpCall, StateIcon, StepRow } from "./parts.tsx";
import { Companion } from "./Companion.tsx";
import { Said } from "./markdown.tsx";
import { useCompanion } from "./prefs.ts";
import { AnswerChips, DocumentCard, type FileOpener, LinkCards } from "./Sources.tsx";
import { clock, closesTurn, compactCount, type Item, linksIn, type Source, sourcesFor, tilde, type ThreadView, type View, writtenAt } from "./view.ts";

type Props = {
  view: View;
  speaker?: string | undefined;
  client: Client;
  root: string | undefined;
  onDone(): void;
  onError(cause: unknown): void;
  onReview(checkpoint: number): void;
  model: string;
  running: boolean;
  /** Threads of this conversation still work after its turn, and may still ask. */
  working: boolean;
  onAnswer(planId: string, approved: boolean): void;
  /** Turns the plan down and asks for it to be made again with this change. */
  onEdit(planId: string, change: string): void;
  onDecide(approvalId: string, answer: Answer): void;
  /** The user answers a thread's question, or null leaves it to the coordinator. */
  onAsk(askId: string, text: string | null): void;
  project: string | undefined;
  onSaveRule(approvalId: string): Promise<boolean>;
  onOpenThread(id: string): void;
  /** Goes on after a run stopped at the spend limit, and changes that limit. */
  /** `agent` names the outside agent the work was held on. */
  onContinue(text: string, agent?: string): void;
  /** Carries the threads held on `from` on, on this outside agent's id or "" for Tandem's own. */
  onSwitch(runtime: string, from: string): void;
  runtimes: RuntimeChoice[];
  onLimit(): void;
  /** Documents agents have kept, so that writing one shows as a card. */
  documents: Artifact[];
  onDocument(document: Artifact): void;
  onLink(url: string): void;
  opener: FileOpener;
  onSources(sources: Source[]): void;
  /** The project a picture is kept in, and how more are asked for. */
  projectId: string | undefined;
  onMore(text: string): void;
};

/** What the user decides on besides the threads. Nothing here is a promise: a share Tandem has no basis for says unknown. */
function PlanDetails({ card }: { card: PlanCard }) {
  return (
    <div className="flex flex-col gap-space-2 text-ui-meta">
      {card.goal && (
        <p className="rounded-radius-md border border-line bg-surface p-space-2">
          <span className="block text-ink-2">Goal</span>
          {card.goal}
        </p>
      )}
      <p className="text-ink-2">
        {card.concurrency} at a time · {card.verifier ? "A Verifier checks changes on another model family when one is connected." : "No Verifier."}
      </p>
      {card.quota.length > 0 && (
        <div className="rounded-radius-md border border-line bg-surface p-space-2">
          <p className="text-ink-2">What it may use of your quota</p>
          <ul>
            {card.quota.map((window) => (
              <li key={`${window.agent}${window.kind}`} className="flex items-center gap-space-2">
                <span>
                  {window.agent} · {windowKinds[window.kind]}
                  {window.used !== null && ` · ${Math.round(window.used * 100)}% used`}
                </span>
                <span className="ml-auto">{window.share === "estimated" && window.percent !== undefined ? `about ${window.percent}% of what is left` : "share of this plan unknown"}</span>
                <span className="rounded-radius-full border border-line px-space-2 text-ui-small">{window.share}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-ink-2">Dollars are shown only for keys that are billed per use, and Tandem makes no estimate of them yet.</p>
    </div>
  );
}

type PlanProps = Pick<Props, "view" | "running" | "onAnswer" | "onEdit" | "onOpenThread"> & { item: Extract<Item, { kind: "plan" }> };

function Plan({ item, view, running, onAnswer, onEdit, onOpenThread }: PlanProps) {
  const [editing, setEditing] = useState(false);
  const [change, setChange] = useState("");
  const goal = view.goals.find((each) => each.planId === item.planId);
  const threads = item.threads.map((id) => view.threads.get(id)!);
  const done = threads.filter((thread) => thread.status === "completed").length;
  const waiting = item.approved === null && running;
  const writes = item.tasks.filter((task) => task.edits).length;
  return (
    <section aria-label="Plan" className={`flex flex-col gap-space-2 rounded-radius-ml p-space-3 ${waiting ? "border border-line bg-surface" : "bg-bg"}`}>
      <div className="flex items-center gap-space-2">
        <ListTodo size={14} className="text-ink-2" aria-hidden="true" />
        <h2 className="text-ui-strong">Plan</h2>
        <p className="text-ui-meta text-ink-2">
          {item.approved === false ? "Not started" : `${done} of ${item.tasks.length} done`}
          {goal && !goalSettled(goal) && done === item.tasks.length && " · not complete until its goal is met"}
          {writes > 0 && ` · ${writes} ${writes === 1 ? "step edits" : "steps edit"} files`}
        </p>
      </div>
      <ul>
        {item.tasks.map((task, index) => {
          const thread: ThreadView | undefined = threads[index];
          return (
            <li key={index} className="flex min-h-[28px] items-center gap-space-2">
              <StateIcon state={thread?.needsYou ? "needsYou" : (thread?.status ?? "waiting")} />
              <span className={thread?.status === "completed" ? "text-ink-2 line-through" : ""}>{task.title}</span>
              {task.tasks && (
                <span className="shrink-0 rounded-radius-full border border-line px-space-2 text-ui-meta text-ink-2">
                  {task.tasks.length} {task.tasks.length === 1 ? "task" : "tasks"}
                </span>
              )}
              {task.on && <span className="shrink-0 text-ui-meta text-ink-2">on {task.on}</span>}
              {task.servers?.length ? (
                <span className="shrink-0 rounded-radius-full border border-line px-space-2 text-ui-meta text-ink-2">Uses {task.servers.join(", ")}</span>
              ) : null}
              {task.edits && (
                <span className="flex shrink-0 items-center gap-space-1 rounded-radius-full bg-warn-bg px-space-2 text-ui-meta text-warn-ink">
                  <SquarePen size={12} aria-hidden="true" />
                  Edits files
                </span>
              )}
              {thread && (
                <button type="button" onClick={() => onOpenThread(thread.id)} className="ml-auto h-[24px] rounded-radius-full border border-line bg-surface px-space-2 text-ui-small">
                  Open thread
                </button>
              )}
              {waiting && <span className="ml-auto max-w-[60%] truncate text-ui-meta text-ink-2">{task.brief}</span>}
            </li>
          );
        })}
      </ul>
      {writes > 0 && (
        <p className="flex items-center gap-space-1 text-ui-meta text-ink-2">
          <Lock size={12} aria-hidden="true" />
          Steps that edit files run one at a time, each in its own git worktree where there is a repository. File edits can be undone, commands cannot.
        </p>
      )}
      {item.card && <PlanDetails card={item.card} />}
      {waiting && editing && (
        <form
          className="flex items-center gap-space-2"
          onSubmit={(event) => {
            event.preventDefault();
            onEdit(item.planId, change.trim());
          }}
        >
          <input aria-label="What to change in the plan" value={change} onChange={(event) => setChange(event.target.value)} autoFocus className="h-[28px] min-w-0 flex-1 rounded-radius-md border border-line bg-surface px-space-2" />
          <button type="submit" disabled={!change.trim()} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary disabled:opacity-50">
            Send change
          </button>
          <button type="button" onClick={() => setEditing(false)} className="h-[28px] rounded-radius-md px-space-2">
            Cancel
          </button>
        </form>
      )}
      {waiting && !editing && (
        <div className="flex items-center gap-space-2">
          <button type="button" onClick={() => onAnswer(item.planId, true)} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
            Approve plan
          </button>
          <button type="button" onClick={() => setEditing(true)} className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3">
            Edit plan
          </button>
          <button type="button" onClick={() => onAnswer(item.planId, false)} className="h-[28px] rounded-radius-md px-space-2 text-danger">
            Reject
          </button>
          {!item.tasks.some((task) => task.edits) && <p className="ml-auto text-ui-meta text-ink-2">Threads can only read.</p>}
        </div>
      )}
    </section>
  );
}

function Compaction({ item }: { item: Extract<Item, { kind: "compaction" }> }) {
  const [open, setOpen] = useState(true);
  return (
    <section aria-label="Compacted" className="flex flex-col gap-space-2">
      <p className="flex items-center gap-space-2 text-ui-meta text-ink-2 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
        {item.count} earlier messages compacted · about {compactCount(item.tokensBefore)} → {compactCount(item.tokensAfter)} tokens
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="h-[24px] text-ink">
          {open ? "Hide" : "Show summary"}
        </button>
      </p>
      {open && (
        <div className="flex flex-col gap-space-2 rounded-radius-ml border border-line bg-surface p-space-3">
          <h2 className="flex items-center gap-space-2 text-ui-strong">
            <ScrollText size={14} className="text-ink-2" aria-hidden="true" />
            What I keep from those messages
          </h2>
          <p className="whitespace-pre-wrap">{item.summary}</p>
          <p className="text-ui-meta text-ink-2">The messages are still saved and stay above.</p>
        </div>
      )}
    </section>
  );
}

/** Time and copy under a message, shown on hover and reachable by keyboard. */
function MessageActions({ text, at }: { text: string; at: number }) {
  return (
    <span className="flex items-center gap-space-1 text-ui-meta text-ink-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
      {clock(at)}
      <button
        type="button"
        aria-label="Copy message"
        onClick={() => void navigator.clipboard.writeText(text)}
        className="flex size-[24px] items-center justify-center"
      >
        <Copy size={14} />
      </button>
    </span>
  );
}

export function Transcript(props: Props) {
  const { view, model, running } = props;
  // A question can be answered while the turn runs, and after it while its threads go on.
  const live = running || props.working;
  const speaker = props.speaker ?? "Coordinator";
  const { name: crew, quiet } = useCompanion();
  let spoken = false;
  const documents = (index: number) =>
    writtenAt(view, index, props.documents).map(({ document, version }) => (
      <DocumentCard key={document.path} title={document.title} version={version} onOpen={() => props.onDocument(document)} />
    ));
  return (
    <div role="log" aria-label="Conversation" className="selectable flex flex-col gap-space-5">
      {view.items.map((item, index) => {
        if (item.kind === "user") {
          spoken = false;
          return (
            <div key={item.seq} className="group flex flex-col items-end gap-space-1">
              {item.attachments && (
                <div role="group" aria-label="Attached files" className="flex max-w-[480px] flex-wrap justify-end gap-space-2">
                  {item.attachments.map((attachment) => (
                    <SentChip key={attachment.id} client={props.client} attachment={attachment} />
                  ))}
                </div>
              )}
              <p className="max-w-[480px] rounded-radius-ml bg-bg px-space-3 py-space-2 whitespace-pre-wrap">{item.text}</p>
              <LinkCards links={linksIn(item.text)} onOpen={props.onLink} />
              <MessageActions text={item.text} at={item.at} />
            </div>
          );
        }
        if (item.kind === "context") {
          return (
            <div key={item.seq} aria-label="Instructions" role="group" className="flex flex-wrap items-center gap-space-2">
              <p className="text-ui-meta text-ink-2">Instructions</p>
              {item.files.map((file) => (
                <span key={file} title={file} className="flex h-[24px] items-center gap-space-1 rounded-radius-full border border-line px-space-2 text-ui-small">
                  <FileText size={12} className="text-ink-2" aria-hidden="true" />
                  {tilde(file).split("/").slice(-2).join("/")}
                </span>
              ))}
            </div>
          );
        }
        if (item.kind === "step") {
          // Calls in a row are one group, headed by how many they were.
          const server = (other: Item | undefined) => (other?.kind === "step" ? mcpCall(other.step.call.name)?.server : undefined);
          if (!server(item)) {
            return (
              <Fragment key={item.seq}>
                <StepRow step={item.step} />
                {documents(index)}
              </Fragment>
            );
          }
          if (server(view.items[index - 1])) return null;
          let end = index;
          while (server(view.items[end])) end++;
          const run = view.items.slice(index, end) as Extract<Item, { kind: "step" }>[];
          const servers = new Set(run.map(server)).size;
          const taken = run.reduce((sum, { step }) => sum + step.durationMs, 0);
          return (
            <div key={item.seq} className="flex flex-col gap-space-1">
              <p className="flex items-center gap-space-1 text-ui-meta text-ink-2">
                <Plug size={12} aria-hidden="true" />
                {run.length} tool {run.length === 1 ? "call" : "calls"} · {servers} {servers === 1 ? "server" : "servers"} · {(taken / 1000).toFixed(1)}s
              </p>
              {run.map(({ step }) => (
                <StepRow key={step.call.id} step={step} />
              ))}
            </div>
          );
        }
        if (item.kind === "approval") {
          const who = item.threadId ? view.threads.get(item.threadId)!.title : speaker;
          return <Approval key={item.seq} item={item} who={who} running={live} onAnswer={props.onDecide} project={props.project} onSaveRule={props.onSaveRule} />;
        }
        if (item.kind === "ask") return <Ask key={item.seq} item={item} who={view.threads.get(item.threadId)!.title} running={live && view.threads.get(item.threadId)!.status === "running"} onAnswer={props.onAsk} />;
        if (item.kind === "finding") {
          return (
            <p key={item.seq} className="rounded-radius-md border border-line px-space-3 py-space-2 text-ui-meta text-ink-2">
              Passed a finding from {item.from} to {item.to} · {clock(item.at)}
            </p>
          );
        }
        if (item.kind === "steer") {
          return (
            <p key={item.seq} className="rounded-radius-md border border-line px-space-3 py-space-2 text-ui-meta text-ink-2">
              Sent to {view.threads.get(item.threadId)!.title}: {item.text} · {item.landed ? "landed" : view.threads.get(item.threadId)!.status !== "running" ? "not delivered, the thread ended first" : "lands after its current step"}
            </p>
          );
        }
        if (item.kind === "note") {
          return (
            <p key={item.seq} className="rounded-radius-md border border-line px-space-3 py-space-2 text-ui-meta text-ink-2">
              {view.threads.get(item.threadId)!.title} left a note: {item.text}
            </p>
          );
        }
        if (item.kind === "compaction") return <Compaction key={item.seq} item={item} />;
        if (item.kind === "changes") {
          const { seq, checkpoint, version, at } = item;
          const card = { checkpoint, version, at, client: props.client, root: props.root, onDone: props.onDone, onError: props.onError };
          return <ChangesCard key={seq} {...card} onReview={() => props.onReview(checkpoint)} />;
        }
        if (item.kind === "plan") return <Plan key={item.seq} item={item} {...props} />;
        if (item.kind === "finished") {
          const thread = view.threads.get(item.threadId)!;
          return (
            <Fragment key={item.seq}>
              <p className="flex items-center gap-space-2 pl-[22px] text-ui-meta text-ink-2">
                <StateIcon state={thread.status} size={12} />
                {thread.title} {thread.status === "completed" ? "finished" : thread.status} · {clock(item.at)}
              </p>
              {documents(index)}
            </Fragment>
          );
        }
        if (item.kind === "reports") {
          return (
            <p key={item.seq} className="pl-[22px] text-ui-meta text-ink-2">
              The threads reported back · {clock(item.at)}
            </p>
          );
        }
        if (item.kind === "quota") {
          const current = !running && view.items.slice(index).every((later) => later.kind !== "user");
          const goOn = () => props.onContinue("Continue the work that was held back.", item.agent);
          return <QuotaCard key={item.seq} {...props} onContinue={goOn} onSwitch={(on) => props.onSwitch(on, item.agent)} agent={item.agent} current={current} />;
        }
        if (item.kind === "comparison") {
          const { seq, title, variants } = item;
          return <Comparison key={seq} title={title} variants={variants} client={props.client} onOpenThread={props.onOpenThread} onError={props.onError} />;
        }
        if (item.kind === "verify-ask") return <VerifierAsk key={item.seq} title={item.title} family={item.family} approved={item.approved} live={live} onAnswer={(answer) => props.onDecide(item.verifyId, answer)} />;
        if (item.kind === "verify") return <VerifierCard key={item.seq} title={item.title} agent={item.agent} same={item.same} findings={item.findings} onOpenThread={() => props.onOpenThread(item.threadId)} />;
        if (item.kind === "media") {
          const media = { set: item.set, client: props.client, projectId: props.projectId, running, onMore: props.onMore, onError: props.onError };
          return item.set.kind === "voice" ? <Recording key={item.seq} {...media} /> : item.set.kind === "video" ? <Clip key={item.seq} {...media} /> : <Pictures key={item.seq} {...media} />;
        }
        if (item.kind === "handoff") {
          return (
            <p key={item.seq} role="status" className="text-ui-meta text-ink-2">
              Continued on {item.to}. It got the brief and the notes of {item.from}'s thread, in a new session.
            </p>
          );
        }
        if (item.kind === "notice" && item.text === heldBack) {
          // Only the last one can still be acted on.
          const goOn = () => props.onContinue("Continue where you stopped at the spend limit.");
          return <HeldCard key={item.seq} {...props} onContinue={goOn} current={!running && index === view.items.length - 1} />;
        }
        if (item.kind === "notice") {
          return (
            <p key={item.seq} role="status" className="text-ui-meta text-danger">
              {item.text}
            </p>
          );
        }
        // One header per answer, even when a plan splits its text.
        const header = !spoken;
        spoken = true;
        return (
          <div key={item.seq} className="group flex flex-col gap-space-2">
            {header && (
              <div className="flex items-center gap-space-2">
                <Companion size={24} mark hat={item.hat} />
                {/* The companion talks; the hat says which job it is on. */}
                <p className="text-ui-strong">{item.hat && !quiet ? `${crew} · ${item.hat}` : speaker}</p>
                <BrandMark model={model} />
                <p className="text-ui-meta text-ink-2">· {clock(item.at)}</p>
              </div>
            )}
            <Said text={item.text} onLink={props.onLink} />
            <AnswerChips text={item.text} sources={sourcesFor(view, index)} listed={closesTurn(view.items, index)} onSources={props.onSources} opener={props.opener} />
            <MessageActions text={item.text} at={item.at} />
          </div>
        );
      })}
      {running && view.items.at(-1)?.kind === "user" && <p className="text-ui-meta text-ink-2">Thinking…</p>}
    </div>
  );
}
