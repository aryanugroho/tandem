import { mediaKeepDays, type StorageUse } from "@tandem/core";
import { Folder, FolderOpen, HardDrive, Import as ImportIcon } from "@wonderblok/icons/react";
import { useEffect, useState } from "react";
import type { Client } from "./api.ts";
import { Toggle } from "./parts.tsx";
import { byteSize, tilde } from "./view.ts";

const chips = ["Default context", "In scope for every chat and project", "Trusted"];
const label = (days: number) => (days === 365 ? "1 year" : `${days} days`);
const neverRead = [".env", "*.pem", "keys/", "id_*"];
const button = "flex h-[28px] items-center gap-space-2 rounded-radius-md border border-line px-space-3";

function Always({ title, about }: { title: string; about: string }) {
  return (
    <div className="flex items-center justify-between gap-space-3 p-space-3">
      <div>
        <p>{title}</p>
        <p className="text-ui-meta text-ink-2">{about}</p>
      </div>
      <Toggle label={title} on disabled onChange={Boolean} />
    </div>
  );
}

export function Storage({ client, onImport, onError }: { client: Client; onImport(): void; onError(cause: unknown): void }) {
  const [use, setUse] = useState<StorageUse>();
  useEffect(() => void client.storage().then(setUse, onError), [client, onError]);
  const [keep, setKeep] = useState<number>();
  const [removed, setRemoved] = useState<number | null>(null);
  useEffect(() => void client.housekeeping().then((found) => setKeep(found.keepMediaDays), onError), [client, onError]);
  const [asking, setAsking] = useState<{ days: number; count: number } | null>(null);
  const save = (days: number) =>
    client.saveHousekeeping(days).then((saved) => {
      setKeep(saved.keepMediaDays);
      setRemoved(saved.removed);
      setAsking(null);
    }, onError);
  // Files that would go are counted first, and the user says yes: they cannot be brought back.
  const choose = (days: number) =>
    client.saveHousekeeping(days, true).then((look) => (look.removed > 0 ? setAsking({ days, count: look.removed }) : save(days)), onError);
  if (!use) return <p className="text-ui-meta text-ink-2">Measuring the storage folder…</p>;
  return (
    <>
      <section aria-label="Storage folder" className="flex flex-col gap-space-3 rounded-radius-ml border border-line p-space-4">
        <div className="flex flex-wrap items-center gap-space-3">
          <HardDrive size={20} className="shrink-0 text-accent" aria-hidden="true" />
          <div className="min-w-[200px] flex-1">
            <h3 className="text-ui-strong break-all">{tilde(use.root)}</h3>
            <p className="text-ui-meta text-ink-2">
              {byteSize(use.used)} used · {byteSize(use.free)} free on this disk
            </p>
          </div>
          <button type="button" className={button} onClick={() => void client.revealStorage().catch(onError)}>
            <FolderOpen size={14} aria-hidden="true" />
            Reveal in Finder
          </button>
          <button type="button" className={button} onClick={onImport}>
            <ImportIcon size={14} aria-hidden="true" />
            Import…
          </button>
        </div>
        <ul className="flex flex-wrap gap-space-2">
          {chips.map((chip) => (
            <li key={chip} className="rounded-radius-full bg-accent-bg px-space-2 text-ui-meta text-accent">
              {chip}
            </li>
          ))}
        </ul>
        <ul className="flex flex-wrap gap-space-4 border-t border-line pt-space-3">
          {use.folders.map((folder) => (
            <li key={folder.name} className="flex items-center gap-space-1">
              <Folder size={14} className="text-ink-2" aria-hidden="true" />
              <span className="font-mono">{folder.name}/</span>
              <span className="text-ui-meta text-ink-2">{byteSize(folder.bytes)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Access" className="flex flex-col gap-space-2">
        <h3 className="text-ui-label text-ink-2">Access</h3>
        <div className="flex flex-col divide-y divide-line rounded-radius-ml border border-line">
          <Always title="New projects get this folder" about="As context, in scope and trusted. You can't remove it from a project." />
          <Always title="Chats without a project get it too" about="They can read and write here, but not in project folders." />
          <div className="flex flex-wrap items-center justify-between gap-space-3 p-space-3">
            <div>
              <p>Never read</p>
              <p className="text-ui-meta text-ink-2">Hidden from every agent, even inside trusted folders</p>
            </div>
            <ul aria-label="Never read" className="flex gap-space-2">
              {neverRead.map((pattern) => (
                <li key={pattern} className="rounded-radius-full border border-line px-space-2 font-mono text-ui-meta">
                  {pattern}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
      <section aria-label="Housekeeping" className="flex flex-col gap-space-2">
        <h3 className="text-ui-label text-ink-2">Housekeeping</h3>
        <div className="flex flex-col divide-y divide-line rounded-radius-ml border border-line">
          <div className="flex flex-wrap items-center justify-between gap-space-3 p-space-3">
            <div>
              <p>Keep large media</p>
              <p className="text-ui-meta text-ink-2">Pictures, recordings and clips older than this are removed from storage. Copies you saved to a project stay.</p>
            </div>
            <select
              aria-label="Keep large media"
              value={keep ?? 0}
              disabled={keep === undefined}
              onChange={(event) => void choose(Number(event.target.value))}
              className="rounded-radius-md border border-line bg-surface px-space-2"
            >
              {mediaKeepDays.map((days) => (
                <option key={days} value={days}>
                  {days === 0 ? "Forever" : days === 365 ? "1 year" : `${days} days`}
                </option>
              ))}
            </select>
          </div>
        </div>
        {asking && (
          <div role="alertdialog" aria-label="Remove older media" className="flex flex-wrap items-center gap-space-3 rounded-radius-md border border-line bg-surface p-space-3">
            <p className="mr-auto">
              This removes {asking.count} {asking.count === 1 ? "file" : "files"} older than {label(asking.days)} from storage, and it cannot be undone.
            </p>
            <button type="button" className={button} onClick={() => setAsking(null)}>
              Cancel
            </button>
            <button type="button" className={button} onClick={() => void save(asking.days)}>
              Remove them
            </button>
          </div>
        )}
        {removed !== null && removed > 0 && <p className="text-ui-meta text-ink-2">Removed {removed} {removed === 1 ? "file" : "files"}.</p>}
      </section>
    </>
  );
}
