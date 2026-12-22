import type { MediaSet } from "@tandem/core";
import { useEffect, useState } from "react";
import type { Client } from "./api.ts";

type Props = {
  set: MediaSet;
  client: Client;
  /** The project a picked picture is saved in, if the chat has one. */
  projectId: string | undefined;
  running: boolean;
  /** Asks the coordinator for more, in words. */
  onMore(text: string): void;
  onError(cause: unknown): void;
};

/** A picture read back from the daemon; until it arrives, or if it cannot be read, the tile stays empty. */
function Picture({ client, id, name }: { client: Client; id: string; name: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | undefined;
    let gone = false;
    client
      .media(id)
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
  }, [client, id]);
  return src ? <img src={src} alt={name} className="size-full object-cover" /> : <span className="sr-only">{name}</span>;
}

/** What the coordinator made for the user: pick one, ask for more like it, or keep it in the project. */
export function Pictures({ set, client, projectId, running, onMore, onError }: Props) {
  const [picked, setPicked] = useState(0);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const item = set.items[picked]!;
  const number = picked + 1;
  const keep = async () => {
    setBusy(true);
    try {
      const { path } = await client.useMedia(item.id, projectId!);
      setSaved((all) => ({ ...all, [item.id]: path.split("/").slice(-2).join("/") }));
    } catch (cause) {
      onError(cause);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Pictures" className="flex flex-col gap-space-2">
      <p className="text-ui-meta text-ink-2">
        {set.items.length} {set.items.length === 1 ? "image" : "images"} · ${set.costUsd.toFixed(2)}
      </p>
      <div className="grid max-w-[420px] grid-cols-2 gap-space-2">
        {set.items.map((each, index) => (
          <button
            key={each.id}
            type="button"
            aria-pressed={index === picked}
            aria-label={`Option ${index + 1} of ${set.items.length}`}
            onClick={() => setPicked(index)}
            className={`aspect-video overflow-hidden rounded-radius-md border bg-bg ${index === picked ? "border-primary" : "border-line"}`}
          >
            <Picture client={client} id={each.id} name={each.name} />
          </button>
        ))}
      </div>
      <p className="flex flex-wrap gap-space-2 text-ui-meta text-ink-2">
        <span>{set.model}</span>
        <span>{set.size.replace("x", " × ")}</span>
      </p>
      <p className="selectable max-w-[420px] whitespace-pre-wrap text-ui-small">{set.prompt}</p>
      <div className="flex flex-wrap items-center gap-space-2">
        <button
          type="button"
          disabled={running}
          onClick={() => onMore(`Make more pictures like option ${number} of the last set ("${item.name}"), with the same prompt and settings.`)}
          className="h-[28px] rounded-radius-md border border-line bg-surface px-space-3 disabled:opacity-50"
        >
          More like {number}
        </button>
        <button
          type="button"
          disabled={!projectId || busy || saved[item.id] !== undefined}
          title={projectId ? undefined : "Open a project to keep a picture in it"}
          onClick={() => void keep()}
          className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-strong text-on-primary disabled:opacity-50"
        >
          Use {number}
        </button>
        {saved[item.id] && <span className="text-ui-meta text-ink-2">Saved to {saved[item.id]}</span>}
      </div>
    </section>
  );
}
