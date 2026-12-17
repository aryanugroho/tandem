import type { ImportFound, ImportMode, ImportResult } from "@tandem/core";
import { RefreshCw } from "@wonderblok/icons/react";
import { useCallback, useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { BrandMark, Toggle } from "./parts.tsx";
import { tilde } from "./view.ts";

const vendors: Record<string, string> = { "claude-code": "anthropic", antigravity: "google", codex: "openai" };

const size = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

const count = (number: number, word: string) => number > 0 && `${number} ${word}${number === 1 ? "" : "s"}`;

const about = (found: ImportFound) =>
  [
    count(found.sessions, "session"),
    count(found.plans, "plan"),
    count(found.artifacts, "artifact"),
    count(found.projects.length, "project") ? `${count(found.projects.length, "project")} matched` : "no project matched",
    size(found.bytes),
    found.imported > 0 && `${found.imported} already listed`,
  ]
    .filter(Boolean)
    .join(" · ");

export function Import({ client, onError }: { client: Client; onError(cause: unknown): void }) {
  const [found, setFound] = useState<ImportFound[]>();
  const [choices, setChoices] = useState<Record<string, ImportMode>>({});
  const [result, setResult] = useState<ImportResult>();
  const [busy, setBusy] = useState(false);

  const scan = useCallback(
    () =>
      client.imports().then((next) => {
        setFound(next);
        // Work from a folder you use is worth keeping; the rest is offered, not assumed.
        setChoices((chosen) => Object.fromEntries(next.map((each) => [each.tool, chosen[each.tool] ?? (each.projects.length ? "copy" : "skip")])));
      }, onError),
    [client, onError],
  );
  useEffect(() => void scan(), [scan]);

  const picked = (found ?? []).filter((each) => choices[each.tool] !== "skip");
  const ready = !busy && picked.length > 0;
  const run = () => {
    setBusy(true);
    setResult(undefined);
    client
      .runImport(choices)
      .then((done) => {
        setResult(done);
        return scan();
      }, onError)
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.metaKey && event.key === "Enter" && ready && !document.querySelector('[aria-modal="true"]')) run();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });

  if (!found) return <p className="text-ui-meta text-ink-2">Looking for other tools on this Mac…</p>;
  return (
    <>
      <section aria-label="Found on this Mac" className="flex flex-col gap-space-2">
        <div className="flex items-center justify-between">
          <h3 className="text-ui-label text-ink-2">Found on this Mac</h3>
          <button type="button" onClick={() => void scan()} className="flex h-[26px] items-center gap-space-1">
            <RefreshCw size={14} aria-hidden="true" />
            Scan again
          </button>
        </div>
        {found.length === 0 && <p className="text-ui-meta text-ink-2">Nothing from Claude Code, Antigravity or Codex is on this Mac.</p>}
        {found.map((each) => (
          <div key={each.tool} className="flex flex-col gap-space-2 rounded-radius-ml border border-line p-space-3">
            <div className="flex flex-wrap items-center gap-space-3">
              <BrandMark model={vendors[each.tool]!} />
              <div className="min-w-[200px] flex-1">
                <p className="flex flex-wrap items-baseline gap-space-2">
                  <span className="text-ui-strong">{each.name}</span>
                  <span className="truncate font-mono text-ui-meta text-ink-2">{tilde(each.root)}</span>
                </p>
                <p className="text-ui-meta text-ink-2">{about(each)}</p>
              </div>
              <select
                aria-label={`What to do with ${each.name}`}
                value={choices[each.tool]}
                onChange={(event) => setChoices({ ...choices, [each.tool]: event.target.value as ImportMode })}
                className="h-[26px] rounded-radius-md border border-line bg-surface px-space-2"
              >
                <option value="copy">Copy into storage</option>
                <option value="link">Link only</option>
                <option value="skip">Skip</option>
              </select>
              <Toggle label={`Import ${each.name}`} on={choices[each.tool] !== "skip"} onChange={(on) => setChoices({ ...choices, [each.tool]: on ? "copy" : "skip" })} />
            </div>
            {each.problems.length > 0 && (
              <details className="text-ui-meta text-warn">
                <summary>{count(each.problems.length, "problem")}</summary>
                <ul>
                  {each.problems.map((problem) => (
                    <li key={problem} className="break-all">
                      {tilde(problem)}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ))}
      </section>
      <section aria-label="How importing works" className="flex flex-col gap-space-2">
        <h3 className="text-ui-label text-ink-2">How importing works</h3>
        <dl className="flex flex-col gap-space-3 rounded-radius-ml border border-line p-space-3">
          <div>
            <dt>Copy into storage</dt>
            <dd className="text-ui-meta text-ink-2">
              A readable copy of each conversation goes to your storage folder, without tool output. The tool keeps working with its own files.
            </dd>
          </div>
          <div>
            <dt>Link only</dt>
            <dd className="text-ui-meta text-ink-2">Nothing is copied. Tandem reads the files where they are.</dd>
          </div>
        </dl>
        <p className="text-ui-meta text-ink-2">Never-read rules apply. Secrets Tandem recognizes are left out and listed; it cannot recognize every kind.</p>
      </section>
      {result && (
        <section aria-label="Import result" role="status" className="flex flex-col gap-space-1 rounded-radius-ml bg-bg p-space-3">
          <p className="text-ui-strong">
            Brought in {result.imported}
            {result.unchanged > 0 && ` · ${result.unchanged} already here`}
          </p>
          {result.secrets.length > 0 && (
            <>
              <p className="text-ui-meta">Secrets were left out of these:</p>
              <ul className="text-ui-meta text-ink-2">
                {result.secrets.map((each) => (
                  <li key={each.path} className="break-all">
                    {tilde(each.path)} · line {each.lines.join(", ")}
                  </li>
                ))}
              </ul>
            </>
          )}
          {result.problems.map((problem) => (
            <p key={problem} className="text-ui-meta break-all text-warn">
              {tilde(problem)}
            </p>
          ))}
        </section>
      )}
      <div className="flex items-center justify-between">
        <p className="text-ui-meta text-ink-2">{size(picked.reduce((sum, each) => sum + each.bytes, 0))}</p>
        <button type="button" disabled={!ready} onClick={run} className="flex h-[32px] items-center gap-space-2 rounded-radius-md bg-accent px-space-3 font-semibold text-surface disabled:opacity-40">
          {busy ? "Importing…" : `Import ${picked.length} ${picked.length === 1 ? "source" : "sources"}`}
          <kbd className="font-sans text-ui-meta font-normal">⌘↵</kbd>
        </button>
      </div>
    </>
  );
}
