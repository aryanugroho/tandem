import { ChevronLeft, FileText, Folder, Search, X } from "@wonderblok/icons/react";
import { BrandMark, modelName, StateIcon, stateLabel } from "./parts.tsx";
import { clock, duration, type Step, type ThreadView } from "./view.ts";

type Props = {
  threads: ThreadView[];
  selected: string | null;
  model: string;
  now: number;
  onSelect(id: string | null): void;
  onClose(): void;
};

const steps = {
  read_file: { Icon: FileText, verb: "Read", field: "path" },
  list_directory: { Icon: Folder, verb: "Listed", field: "path" },
  search_files: { Icon: Search, verb: "Searched", field: "query" },
} as const;

function StepRow({ step }: { step: Step }) {
  const { Icon, verb, field } = steps[step.call.name as keyof typeof steps] ?? { Icon: FileText, verb: step.call.name, field: "path" };
  const input = (step.call.input ?? {}) as Record<string, unknown>;
  return (
    <li className={`flex items-center gap-space-2 text-ui-meta ${step.isError ? "text-danger" : "text-ink-2"}`}>
      <Icon size={12} className="shrink-0" aria-hidden="true" />
      <span>{verb}</span>
      <span className="truncate font-mono">{String(input[field] ?? "")}</span>
      {step.isError && <span>failed</span>}
    </li>
  );
}

const activity = (thread: ThreadView, now: number) => {
  if (thread.status !== "running") {
    return thread.status === "completed" ? `done in ${duration(thread.endedAt! - thread.startedAt)}` : stateLabel(thread.status).toLowerCase();
  }
  const current = thread.steps.findLast((step) => !step.done);
  return current ? `${current.call.name.replaceAll("_", " ")} · ${duration(now - thread.startedAt)}` : `working · ${duration(now - thread.startedAt)}`;
};

function Detail({ thread, model, onSelect }: { thread: ThreadView } & Pick<Props, "model" | "onSelect">) {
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
      </header>
      <div className="selectable flex flex-col gap-space-3 overflow-y-auto px-space-4 pb-space-4">
        <p className="flex items-center gap-space-1 text-ui-meta text-ink-2">
          <BrandMark model={model} />
          {modelName(model)} · Researcher · This Mac
        </p>
        <p className="text-ui-meta text-ink-2">Started by the coordinator from your {clock(thread.originAt)} message</p>
        <div className="rounded-radius-ml bg-bg p-space-3">
          <p className="text-ui-label text-ink-2">Brief</p>
          <p className="whitespace-pre-wrap">{thread.brief}</p>
        </div>
        <ul className="flex flex-col gap-space-1">
          {thread.steps.map((step) => (
            <StepRow key={step.call.id} step={step} />
          ))}
        </ul>
        {thread.report && <p className="whitespace-pre-wrap">{thread.report}</p>}
      </div>
    </>
  );
}

export function ThreadsPanel({ threads, selected, model, now, onSelect, onClose }: Props) {
  const thread = threads.find((candidate) => candidate.id === selected);
  // Grouped by the message that started them, newest group first.
  const groups = [...Map.groupBy(threads, (entry) => entry.originAt)].reverse();
  return (
    <aside aria-label="Threads" className="flex w-[400px] shrink-0 flex-col border-l border-line">
      {thread ? (
        <Detail thread={thread} model={model} onSelect={onSelect} />
      ) : (
        <>
          <header className="flex h-[48px] shrink-0 items-center justify-between px-space-3">
            <h2 className="flex h-[26px] items-center gap-space-1 rounded-radius-md bg-bg px-space-2 text-ui-strong">
              Threads <span className="text-ui-meta font-normal text-ink-2">{threads.length}</span>
            </h2>
            <button type="button" aria-label="Close threads" onClick={onClose} className="flex size-[26px] items-center justify-center">
              <X size={16} />
            </button>
          </header>
          <div className="flex flex-col gap-space-4 overflow-y-auto px-space-4 pb-space-4">
            {threads.length === 0 && <p className="text-ui-meta text-ink-2">Threads the coordinator starts show up here.</p>}
            {groups.map(([originAt, members]) => (
              <section key={originAt} className="flex flex-col gap-space-1">
                <h3 className="text-ui-label text-ink-2">
                  From your {clock(originAt)} message · {members.length}
                </h3>
                {members.map((member) => (
                  <button key={member.id} type="button" onClick={() => onSelect(member.id)} className="flex items-start gap-space-2 rounded-radius-md p-space-2 text-left hover:bg-bg">
                    <span className="flex h-[19px] items-center">
                      <StateIcon state={member.status} />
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
    </aside>
  );
}
