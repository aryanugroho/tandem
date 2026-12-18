import type { MediaSet } from "@tandem/core";
import { useEffect, useRef, useState } from "react";
import type { Client } from "./api.ts";

type Props = {
  set: MediaSet;
  client: Client;
  projectId: string | undefined;
  running: boolean;
  onMore(text: string): void;
  onError(cause: unknown): void;
};

/** The script as lines the listener can follow: one per sentence or line break. */
export const linesOf = (script: string) => script.split(/(?<=[.!?])\s+|\n+/).filter((line) => line.trim() !== "");

const clockOf = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/**
 * Which line is being read. The voice gives no timings, so a line is taken to last as long as its share of the
 * characters: close for a steady voice, off where the reading pauses or hurries.
 */
export function lineAt(lines: string[], fraction: number): number {
  const total = lines.reduce((sum, line) => sum + line.length, 0);
  let used = 0;
  for (const [index, line] of lines.entries()) {
    used += line.length;
    if (fraction * total < used) return index;
  }
  return lines.length - 1;
}

/** What the coordinator recorded: listen, follow the script, ask for a line or another voice, keep it in the project. */
export function Recording({ set, client, projectId, running, onMore, onError }: Props) {
  const item = set.items[0]!;
  const lines = linesOf(set.prompt);
  const audio = useRef<HTMLAudioElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [heard, setHeard] = useState({ at: 0, length: 0 });
  const [picked, setPicked] = useState<number | null>(null);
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
  const read = () => {
    const element = audio.current!;
    setHeard({ at: element.currentTime || 0, length: Number.isFinite(element.duration) ? element.duration : 0 });
  };
  const current = heard.length > 0 ? lineAt(lines, heard.at / heard.length) : -1;
  const chosen = picked ?? Math.max(current, 0);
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
    <section aria-label="Recording" className="flex max-w-[480px] flex-col gap-space-2">
      <p className="text-ui-meta text-ink-2">
        {set.voice ?? "Voice"} · ElevenLabs · ${set.costUsd.toFixed(2)}
        {heard.length > 0 && ` · ${clockOf(heard.at)} / ${clockOf(heard.length)}`}
      </p>
      {src ? (
        // The recording is read back from the daemon like a picture; the player is the system's own.
        <audio ref={audio} controls src={src} aria-label={item.name} onTimeUpdate={read} onLoadedMetadata={read} className="w-full" />
      ) : (
        <p className="text-ui-meta text-ink-2">Loading the recording…</p>
      )}
      <ol aria-label="Script" className="flex flex-col gap-space-1">
        {lines.map((line, index) => (
          <li key={index}>
            <button
              type="button"
              aria-label={`Line ${index + 1}`}
              aria-current={index === current ? "true" : undefined}
              aria-pressed={index === chosen}
              onClick={() => setPicked(index)}
              className={`w-full rounded-radius-md px-space-2 py-space-1 text-left ${index === current ? "bg-accent-bg" : ""} ${index === chosen ? "border border-primary" : "border border-transparent"}`}
            >
              {line}
            </button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-space-2">
        <button
          type="button"
          disabled={running}
          onClick={() => onMore(`Record line ${chosen + 1} of that script again, in the same voice (${set.voice ?? "the same one"}): "${lines[chosen]}"`)}
          className="h-[26px] rounded-radius-md border border-line bg-surface px-space-3 disabled:opacity-50"
        >
          Redo line {chosen + 1}
        </button>
        <button
          type="button"
          disabled={running}
          onClick={() => onMore(`Record that script again in another voice (not ${set.voice ?? "this one"}).`)}
          className="h-[26px] rounded-radius-md border border-line bg-surface px-space-3 disabled:opacity-50"
        >
          Another voice
        </button>
        <button
          type="button"
          disabled={!projectId || busy || saved !== null}
          title={projectId ? undefined : "Open a project to keep a recording in it"}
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
