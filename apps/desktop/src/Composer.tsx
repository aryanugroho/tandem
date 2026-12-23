import { maxAttachmentsPerMessage } from "@tandem/core";
import { ArrowUp, Check, Cpu, GitBranch, Laptop, Moon, Paperclip, Square } from "@wonderblok/icons/react";
import { type ReactNode, useRef, useState } from "react";
import type { Client, RuntimeChoice } from "./api.ts";
import { makers } from "./Agents.tsx";
import { attachable, PendingChip } from "./Attachments.tsx";
import { ModelChooser } from "./ModelChooser.tsx";
import { BrandMark, modelName, useDismiss, vendorName } from "./parts.tsx";
import { useAgentModels } from "./useProviders.ts";

type Runtimes = {
  runtimes: RuntimeChoice[];
  /** Empty for the native loop. */
  runtime: string;
  onRuntime(id: string): void;
};
type Models = {
  client: Client;
  /** What plans the next message: "provider:id", or "agent:<id>[:<model>]". */
  model: string;
  coordinator: string;
  onModel(model: string): void;
  onManageProviders(): void;
  onError(cause: unknown): void;
};
type Props = Runtimes & Models & { running: boolean; placeholder?: string | undefined; /** Picks the project, in the box, where one can still be picked. */ project?: ReactNode; /** `clear` empties the box once the files are safely with the daemon; until then a failure leaves them to try again. */
  onSend(text: string, files: File[], clear: () => void): void; onStop(): void };

function WhereThreadsRun({ runtimes, runtime, onRuntime, open, setOpen }: Runtimes & { open: boolean; setOpen(open: boolean): void }) {
  const chosen = runtimes.find((candidate) => candidate.id === runtime);
  const facts = [
    [GitBranch, "Worktree in ~/Tandem/.worktrees"],
    [Moon, "Pauses when the Mac sleeps"],
  ] as const;
  const box = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  return (
    <span ref={box} onKeyDown={(event) => event.key === "Escape" && setOpen(false)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-space-1 text-ui-meta text-ink-2">
        <Laptop size={12} aria-hidden="true" />
        {chosen ? `This Mac · ${chosen.name}` : "This Mac"}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Where threads run"
          className="absolute bottom-full left-0 z-10 mb-space-2 flex w-[440px] max-w-[calc(100vw-48px)] flex-col gap-space-3 rounded-radius-ml border border-line bg-surface p-space-3 shadow-lg"
        >
          <p className="text-ui-meta text-ink-2">Where threads run</p>
          <div className="flex flex-col gap-space-2 rounded-radius-md bg-accent-bg p-space-3">
            <p className="flex items-center gap-space-2 text-ui-strong">
              <Laptop size={14} className="text-accent" aria-hidden="true" />
              This Mac
              <Check size={14} className="ml-auto text-accent" aria-hidden="true" />
            </p>
            <p className="text-ui-meta text-ink-2">Uses your worktrees, tools and keys.</p>
            {facts.map(([Icon, fact]) => (
              <p key={fact} className="flex items-center gap-space-2 text-ui-small text-ink-2">
                <Icon size={14} aria-hidden="true" />
                {fact}
              </p>
            ))}
          </div>
          <label className="flex items-center gap-space-2">
            <Cpu size={14} className="text-ink-2" aria-hidden="true" />
            Runtime
            <select
              value={runtime}
              onChange={(event) => onRuntime(event.target.value)}
              className="ml-auto h-[28px] rounded-radius-md border border-line bg-surface px-space-2"
            >
              <option value="">Native</option>
              {runtimes.map((each) => (
                <option key={each.id} value={each.id} disabled={!each.installed}>
                  {each.installed ? each.name : `${each.name} (not installed)`}
                </option>
              ))}
            </select>
          </label>
          {chosen && (
            <div className="flex flex-col gap-space-1 text-ui-meta text-ink-2">
              <p>Threads use {chosen.name}'s own tools. The coordinator stays native.</p>
              {chosen.browserSignIn ? (
                <p>Tandem keeps its own sign-in for it. Sign in under Settings &gt; Providers.</p>
              ) : chosen.signIn ? (
                <>
                  <p>Tandem keeps its own profile of it, apart from yours. Sign in once, in Terminal:</p>
                  <code className="selectable font-mono break-all">{chosen.signIn}</code>
                </>
              ) : (
                <p>You added it. It starts with an empty profile every time and signs in with the variables you named.</p>
              )}
            </div>
          )}
          {runtimes.some((each) => !each.installed) && (
            <p className="selectable text-ui-meta text-ink-2">
              To add one: {runtimes.filter((each) => !each.installed).map((each) => each.install).join("; ")}
            </p>
          )}
        </div>
      )}
    </span>
  );
}

export function Composer({ client, model, coordinator, onModel, onManageProviders, onError, running, placeholder = "Ask the coordinator, or start threads", project, onSend, onStop, ...where }: Props) {
  const [text, setText] = useState("");
  const [menu, setMenu] = useState<"model" | "where" | null>(null);
  const choosing = menu === "model";
  const setChoosing = (open: boolean) => setMenu(open ? "model" : null);
  const chooser = useDismiss<HTMLSpanElement>(choosing, () => setChoosing(false));
  const [files, setFiles] = useState<File[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const [kind, agentId = "", ...rest] = model.split(":");
  const agentModel = rest.join(":");
  const agent = kind === "agent" ? where.runtimes.find((each) => each.id === agentId) : undefined;
  // Its name, as the agent gives it ("Opus 5.6" for "opus").
  const offered = useAgentModels(client, agent?.installed && agentModel ? agentId : "", onError)[agentId]?.models.find((each) => each.id === agentModel)?.name;
  const add = (more: FileList | File[]) => {
    // Copied now: emptying the file input empties its list, maybe before React reads it.
    const added = [...more];
    setFiles((known) => [...known, ...added].slice(0, maxAttachmentsPerMessage));
  };
  const send = () => {
    if (running || text.trim() === "") return;
    onSend(text.trim(), files, () => {
      setText("");
      setFiles([]);
    });
  };
  return (
    <div
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        // Dropped text is for the text box.
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        add(event.dataTransfer.files);
      }}
      className="flex w-full flex-col gap-space-2 rounded-radius-ml border border-line bg-surface pt-space-3 pr-space-2 pb-space-2 pl-space-3"
    >
      {files.length > 0 && (
        <div role="group" aria-label="Attached files" className="flex flex-wrap gap-space-2">
          {files.map((file, index) => (
            <PendingChip key={`${file.name}-${index}`} file={file} onRemove={() => setFiles(files.filter((_, at) => at !== index))} />
          ))}
        </div>
      )}
      <textarea
        aria-label="Message"
        placeholder={placeholder}
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onPaste={(event) => {
          // A pasted screenshot or file is attached; pasted text goes in as it is.
          if (event.clipboardData.files.length === 0) return;
          event.preventDefault();
          add(event.clipboardData.files);
        }}
        onKeyDown={(event) => {
          // Enter while an input method is composing belongs to the input method.
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send();
        }}
        className="field-sizing-content max-h-[160px] resize-none bg-transparent select-text outline-none! placeholder:text-ink-2"
      />
      {/* The popups hang off the whole row, so a button further along does not push them off the window. */}
      <div className="relative flex items-center justify-between">
        <div className="flex flex-wrap items-center gap-space-3 px-space-1 text-ui-small">
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            aria-label="Attach files"
            accept={attachable}
            onChange={(event) => {
              add(event.target.files!);
              event.target.value = "";
            }}
          />
          <button type="button" aria-label="Attach" onClick={() => picker.current!.click()} className="flex size-[22px] items-center justify-center text-ink-2">
            <Paperclip size={14} aria-hidden="true" />
          </button>
          {project}
          <span ref={chooser} className="min-w-0" onKeyDown={(event) => event.key === "Escape" && setChoosing(false)}>
            <button type="button" aria-expanded={choosing} onClick={() => setChoosing(!choosing)} className="flex min-w-0 items-center gap-space-1">
              <BrandMark model={kind === "agent" ? `${makers[agentId]}:` : model} />
              <span className="truncate">{kind === "agent" ? (offered ?? (agentModel || "Default model")) : modelName(model)}</span>
              <span className="text-ui-meta text-ink-2">{kind === "agent" ? (agent?.name ?? agentId) : vendorName(model)}</span>
            </button>
            {choosing && (
              <ModelChooser
                client={client}
                chosen={model}
                coordinator={coordinator}
                onChoose={(chosen) => {
                  onModel(chosen);
                  setChoosing(false);
                }}
                runtimes={where.runtimes}
                runtime={where.runtime}
                onRuntime={(id) => {
                  where.onRuntime(id);
                  setChoosing(false);
                }}
                runsOn={where.runtimes.find((runtime) => runtime.id === where.runtime)?.name ?? "Native"}
                onRunsOn={() => setMenu("where")}
                onManage={onManageProviders}
                onError={onError}
              />
            )}
          </span>
          <WhereThreadsRun {...where} open={menu === "where"} setOpen={(open) => setMenu(open ? "where" : null)} />
        </div>
        <button
          type="button"
          aria-label={running ? "Stop" : "Send"}
          disabled={!running && text.trim() === ""}
          onClick={running ? onStop : send}
          className="flex size-[26px] shrink-0 items-center justify-center rounded-radius-full bg-primary text-on-primary disabled:opacity-40"
        >
          {running ? <Square size={12} /> : <ArrowUp size={14} />}
        </button>
      </div>
    </div>
  );
}
