import { CircleCheck, RefreshCw, X } from "@wonderblok/icons/react";
import { type FormEvent, useState } from "react";
import type { Client } from "./api.ts";

const field = "h-[32px] rounded-radius-md border border-line bg-surface px-space-3";
type Props = { client: Client; onClose(): void; onAdded(): void; onError(cause: unknown): void };

/** Any agent that speaks ACP over stdio, run in the same sandbox as the built-in ones. */
export function AddAgent({ client, onClose, onAdded, onError }: Props) {
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [variables, setVariables] = useState("");
  const [tested, setTested] = useState<{ ok: boolean; message: string } | "testing" | null>(null);
  const agent = () => ({ name, command, env: variables.split(/[\s,]+/).filter(Boolean) });
  const add = (event: FormEvent) => {
    event.preventDefault();
    client.addAgent(agent()).then(() => {
      onAdded();
      onClose();
    }, onError);
  };
  const test = () => {
    setTested("testing");
    client.testAgent(agent()).then(setTested, (cause) => (setTested(null), onError(cause)));
  };
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-shadow">
      <form role="dialog" aria-modal="true" aria-label="Add an ACP agent" onSubmit={add} className="flex max-h-[90vh] w-[480px] flex-col gap-space-3 overflow-y-auto rounded-radius-ml bg-surface p-space-5 shadow-xl">
        <div className="flex items-start gap-space-3">
          <div className="flex-1">
            <h2 className="text-ui-strong">Add an ACP agent</h2>
            <p className="text-ui-meta text-ink-2">Any agent that speaks ACP over stdio.</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="flex size-[24px] items-center justify-center">
            <X size={14} />
          </button>
        </div>
        <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
          Name
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} className={`${field} text-ink`} />
        </label>
        <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
          Command
          <input value={command} placeholder="aider --acp" onChange={(event) => setCommand(event.target.value)} className={`${field} font-mono text-ink`} />
        </label>
        <p className="text-ui-meta text-ink-2">Runs in the thread's folder, in the same sandbox as the built-in agents.</p>
        <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
          Environment variables
          <input value={variables} placeholder="ACME_API_KEY" onChange={(event) => setVariables(event.target.value)} className={`${field} font-mono text-ink`} />
        </label>
        <p className="text-ui-meta text-ink-2">
          Values come from the Keychain when it starts, never from a file. Add one in Terminal with:{" "}
          <code className="selectable font-mono">security add-generic-password -s dev.tandem.app -a mcp:NAME -w</code>
        </p>
        {tested === "testing" && <p role="status" className="text-ink-2">Starting it…</p>}
        {tested && tested !== "testing" && (
          <div role="status" className={`flex gap-space-2 rounded-radius-md p-space-3 ${tested.ok ? "bg-ok-bg" : "bg-danger-bg"}`}>
            {tested.ok && <CircleCheck size={14} className="shrink-0 text-ok" aria-hidden="true" />}
            <p className="text-ui-meta break-words whitespace-pre-wrap">{tested.message}</p>
          </div>
        )}
        <p className="text-ui-meta text-ink-2">
          <span className="rounded-radius-full bg-warn-bg px-space-2 text-ui-label text-warn">ACP · own tools</span> Lower trust than native threads: it brings its own tools.
        </p>
        <div className="flex items-center justify-end gap-space-2">
          <button type="button" onClick={onClose} className="h-[30px] px-space-3">
            Cancel
          </button>
          <button type="button" onClick={test} disabled={tested === "testing"} className="flex h-[30px] items-center gap-space-1 rounded-radius-md border border-line px-space-3">
            <RefreshCw size={14} aria-hidden="true" />
            Test
          </button>
          <button type="submit" className="h-[30px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary">
            Add agent
          </button>
        </div>
      </form>
    </div>
  );
}
