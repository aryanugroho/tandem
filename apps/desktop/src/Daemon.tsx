import { LoaderCircle, RotateCcw, ShieldCheck, X } from "@wonderblok/icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Client } from "./api.ts";
import type { Shell } from "./connect.ts";
import { TandemMark } from "./parts.tsx";

/** Seconds waited before each try to reach a daemon that stopped answering. */
const delays = [1, 2, 3, 5, 8];
const checkMilliseconds = 5000;
const backMilliseconds = 6000;

const button = "h-[28px] rounded-radius-md px-space-3";

export function DaemonFailed({ error, shell, onRestarted }: { error: string; shell: Shell; onRestarted(): void }) {
  const [log, setLog] = useState("");
  const [problem, setProblem] = useState(error);
  const [busy, setBusy] = useState(false);
  useEffect(() => void shell.log().then(setLog, () => setLog("")), [shell, problem]);
  const restart = async () => {
    setBusy(true);
    try {
      await shell.restart();
      onRestarted();
    } catch (cause) {
      setProblem(String(cause));
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface/80 p-space-6">
      <div role="alertdialog" aria-modal="true" aria-labelledby="daemon-failed" className="flex w-[430px] max-w-full flex-col gap-space-4 rounded-radius-lg border border-line bg-surface p-space-6 shadow-xl">
        <div className="flex items-start gap-space-3">
          <TandemMark />
          <div className="flex flex-col gap-space-1">
            <h2 id="daemon-failed" className="text-ui-heading">
              Tandem's daemon didn't start
            </h2>
            <p className="text-ui-small text-ink-2">{problem}</p>
          </div>
        </div>
        {log && <pre className="max-h-[160px] overflow-auto rounded-radius-md bg-bg p-space-3 text-ui-small whitespace-pre-wrap">{log}</pre>}
        <p className="flex items-center gap-space-2 text-ui-small text-ink-2">
          <ShieldCheck size={14} className="shrink-0 text-ok" aria-hidden="true" />
          Your projects, memory and threads are safe in your storage folder.
        </p>
        <div className="flex flex-wrap justify-end gap-space-2">
          <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(`${problem}\n\n${log}`)}>
            Copy diagnostics
          </button>
          <button type="button" className={`${button} border border-line`} onClick={() => void shell.openLog()}>
            Open logs
          </button>
          <button type="button" disabled={busy} className={`${button} flex items-center gap-space-2 bg-primary font-semibold text-on-primary disabled:opacity-40`} onClick={() => void restart()}>
            <RotateCcw size={14} aria-hidden="true" />
            Restart
          </button>
        </div>
      </div>
    </div>
  );
}

type State = { at: "ok" } | { at: "back" } | { at: "lost"; attempt: number; wait: number } | { at: "failed"; error: string };

/** Notices a daemon that stopped answering, brings it back, and says so. */
export function DaemonStatus({ client, shell, onBack }: { client: Client; shell: Shell; onBack(): void }) {
  const [state, setState] = useState<State>({ at: "ok" });
  const trying = useRef(false);

  const attempt = useCallback(
    async (number: number) => {
      if (trying.current) return;
      trying.current = true;
      try {
        await shell.reconnect();
        await client.health();
        setState({ at: "back" });
        onBack();
      } catch (cause) {
        const next = number + 1;
        setState(next > delays.length ? { at: "failed", error: String(cause) } : { at: "lost", attempt: next, wait: delays[next - 1]! });
      } finally {
        trying.current = false;
      }
    },
    [client, shell, onBack],
  );

  useEffect(() => {
    if (state.at === "failed") return;
    if (state.at === "lost") {
      const tick = setTimeout(() => {
        if (state.wait > 1) setState({ ...state, wait: state.wait - 1 });
        else void attempt(state.attempt);
      }, 1000);
      return () => clearTimeout(tick);
    }
    const check = setInterval(() => void client.health().catch(() => setState({ at: "lost", attempt: 1, wait: delays[0]! })), checkMilliseconds);
    return () => clearInterval(check);
  }, [state, client, attempt]);

  useEffect(() => {
    if (state.at !== "back") return;
    const timer = setTimeout(() => setState({ at: "ok" }), backMilliseconds);
    return () => clearTimeout(timer);
  }, [state.at]);

  if (state.at === "failed") {
    return (
      <DaemonFailed
        error={state.error}
        shell={shell}
        onRestarted={() => {
          setState({ at: "back" });
          onBack();
        }}
      />
    );
  }
  if (state.at === "lost") {
    return (
      <div role="status" className="fixed top-space-2 left-1/2 z-50 flex w-[560px] max-w-[calc(100%-32px)] -translate-x-1/2 items-center gap-space-3 rounded-radius-ml border border-line bg-warn-bg px-space-4 py-space-2 shadow-lg">
        <LoaderCircle size={16} className="shrink-0 animate-spin text-warn" aria-hidden="true" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-ui-strong">Lost the connection to the Tandem daemon. Reconnecting in {state.wait} s</span>
          <span className="text-ui-small text-ink-2">
            Attempt {state.attempt} of {delays.length} · your chats and memory are saved
          </span>
        </span>
        <button type="button" className={`${button} shrink-0 border border-line bg-surface`} onClick={() => void attempt(state.attempt)}>
          Retry now
        </button>
      </div>
    );
  }
  if (state.at === "back") {
    return (
      <div role="status" className="fixed right-space-4 bottom-space-4 z-50 flex items-center gap-space-3 rounded-radius-ml border border-line bg-surface px-space-4 py-space-3 shadow-lg">
        <TandemMark />
        <span className="flex flex-col">
          <span className="text-ui-strong">Back online</span>
          <span className="text-ui-small text-ink-2">Tandem read everything again.</span>
        </span>
        <button type="button" aria-label="Dismiss" className="ml-space-2 text-ink-2" onClick={() => setState({ at: "ok" })}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    );
  }
  return null;
}
