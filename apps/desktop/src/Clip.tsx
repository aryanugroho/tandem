import type { MediaSet } from "@tandem/core";
import { useEffect, useState } from "react";
import type { Client } from "./api.ts";

type Props = {
  set: MediaSet;
  client: Client;
  projectId: string | undefined;
  running: boolean;
  onMore(text: string): void;
  onError(cause: unknown): void;
};

/** A clip the coordinator cut: watch it, ask for another range or size, keep it in the project. */
export function Clip({ set, client, projectId, running, onMore, onError }: Props) {
  const item = set.items[0]!;
  const [src, setSrc] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let url: string | undefined;
    let gone = false;
    client
      .media(item.id)
      .then((blob) => {
        if (gone) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, item.id]);
  const keep = async () => {
    setBusy(true);
    try {
      const { path } = await client.useMedia(item.id, projectId!);
      setSaved(path.split("/").slice(-2).join("/"));
    } catch (cause) {
      onError(cause);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Clip" className="flex max-w-[480px] flex-col gap-space-2">
      <p className="text-ui-meta text-ink-2">From {set.prompt} · {set.size}</p>
      {src ? (
        // Read back from the daemon like a picture; the player is the system's own.
        <video controls src={src} aria-label={item.name} className="w-full rounded-radius-md bg-black" />
      ) : (
        <p className="text-ui-meta text-ink-2">Loading the clip…</p>
      )}
      <div className="flex flex-wrap items-center gap-space-2">
        <button
          type="button"
          disabled={running}
          onClick={() => onMore(`Trim ${JSON.stringify(set.prompt)} again with a different range or size. Ask me what to change.`)}
          className="h-[26px] rounded-radius-md border border-line bg-surface px-space-3 disabled:opacity-50"
        >
          Change the range
        </button>
        <button
          type="button"
          disabled={!projectId || busy || saved !== null}
          title={projectId ? undefined : "Open a project to keep a clip in it"}
          onClick={() => void keep()}
          className="h-[26px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary disabled:opacity-50"
        >
          Save
        </button>
        {saved && <span className="text-ui-meta text-ink-2">Saved to {saved}</span>}
      </div>
    </section>
  );
}
