import { randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { MediaItem, MediaSet } from "@tandem/core";
import { type ImageRequest, MediaError, type MediaService } from "@tandem/agent";
import { apiHosts } from "@tandem/providers";
import { canonicalPath, isInside, redact } from "@tandem/tools";
import { safeName } from "./attachments.ts";

export { MediaError };

/** The model that makes pictures. */
export const imageModel = "gpt-image-2.6-flare";
const maxImageBytes = 25 * 1024 * 1024;
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// shortcut: OpenAI's list prices (US dollars per million tokens) and output sizes as read on 2026-12-18; an estimate is
// shown before every call and the real cost comes from the reply's own token counts, so update these when they change.
const perMillion = { textIn: 5, imageIn: 8, imageOut: 30 };
// Output tokens for one picture at low, medium and high quality: square, portrait, landscape.
const outputTokens = { low: [272, 408, 400], medium: [1056, 1584, 1568], high: [4160, 6240, 6208] } as const;
const sizeIndex = { "1024x1024": 0, "1024x1536": 1, "1536x1024": 2 } as const;

type Usage = { input_tokens?: number; output_tokens?: number; input_tokens_details?: { text_tokens?: number; image_tokens?: number } };
type Reply = { data?: { b64_json?: string }[]; usage?: Usage; error?: { message?: string } };

export type MediaOptions = {
  storageRoot: string;
  /** The OpenAI key, asked for at each use. */
  key(): string | undefined;
  /** Whether the day's spend limit leaves room for `usd` more. */
  room(usd: number): boolean;
  fetch?: typeof fetch;
};

/** Pictures Tandem made, kept as `<storage>/artifacts/media/<id>.png` with the words that made them beside each. */
export function createMedia({ storageRoot, key, room, fetch: get = fetch }: MediaOptions) {
  const folder = path.join(storageRoot, "artifacts", "media");
  const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  const estimate = (request: ImageRequest) => ({
    usd: request.count * ((outputTokens[request.quality][sizeIndex[request.size]] * perMillion.imageOut) / 1e6) + (request.prompt.length / 4) * (perMillion.textIn / 1e6),
    model: imageModel,
  });
  const costOf = (usage: Usage | undefined, request: ImageRequest) => {
    if (usage?.output_tokens === undefined) return estimate(request).usd;
    const details = usage.input_tokens_details;
    const text = details?.text_tokens ?? usage.input_tokens ?? 0;
    return (usage.output_tokens * perMillion.imageOut + text * perMillion.textIn + (details?.image_tokens ?? 0) * perMillion.imageIn) / 1e6;
  };

  /** The file, opened without following a link and without waiting on a pipe, and only if it is a picture. */
  function open(id: string): { item: MediaItem; bytes: Buffer; prompt: string } | null {
    const file = path.join(folder, `${id}.png`);
    if (!idPattern.test(id) || !existsSync(file)) return null;
    let handle: number;
    try {
      handle = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch {
      return null;
    }
    try {
      const stats = fstatSync(handle);
      if (!stats.isFile() || stats.size > maxImageBytes) return null;
      const bytes = readFileSync(handle);
      if (!bytes.subarray(0, 8).equals(png)) return null;
      const note = (() => {
        try {
          return JSON.parse(readFileSync(path.join(folder, `${id}.json`), "utf8")) as { name?: string; prompt?: string };
        } catch {
          return {};
        }
      })();
      return { item: { id, name: safeName(note.name ?? `${id}.png`), mime: "image/png", size: bytes.length }, bytes, prompt: String(note.prompt ?? "") };
    } finally {
      closeSync(handle);
    }
  }

  const service: MediaService = {
    blocked(usd) {
      if (!key()) return "There is no OpenAI key yet: add one under Settings, then Agents, to make pictures.";
      if (!room(usd)) return "This would pass today's spend limit. Raise the limit in Settings, or ask for fewer or smaller pictures.";
      return null;
    },
    estimateImages: estimate,
    async images(request, signal): Promise<MediaSet> {
      const secret = key();
      if (!secret) throw new MediaError("There is no OpenAI key yet.");
      let reply: Reply;
      try {
        // A redirect would send the key to another host.
        const response = await get(`${apiHosts.openai}/images/generations`, {
          method: "POST",
          headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
          body: JSON.stringify({ model: imageModel, prompt: request.prompt, n: request.count, size: request.size, quality: request.quality, output_format: "png" }),
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
        });
        reply = (await response.json().catch(() => ({}))) as Reply;
        if (!response.ok) throw new MediaError(`OpenAI said ${response.status}: ${String(reply.error?.message ?? "no reason given").slice(0, 300)}`);
      } catch (error) {
        if (error instanceof MediaError) throw new MediaError(redact(error.message, [secret]));
        if (signal.aborted) throw error;
        throw new MediaError("Could not reach OpenAI.");
      }
      // OpenAI has billed for this reply, so a failure from here on still carries its cost.
      const costUsd = costOf(reply.usage, request);
      try {
        // Only as many as were asked for are kept.
        const made = (reply.data ?? []).flatMap((each) => (typeof each.b64_json === "string" ? [Buffer.from(each.b64_json, "base64")] : [])).slice(0, request.count);
        if (made.length === 0 || made.some((bytes) => bytes.length > maxImageBytes || !bytes.subarray(0, 8).equals(png))) throw new MediaError("OpenAI did not send pictures this can show.", costUsd);
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        const stem = safeName(request.prompt.split(/\s+/).slice(0, 4).join(" ")).replace(/\s+/g, "-").toLowerCase();
        const items = made.map((bytes, index): MediaItem => {
          const id = randomUUID();
          const name = `${stem}-${index + 1}.png`;
          writeFileSync(path.join(folder, `${id}.png`), bytes, { mode: 0o600 });
          writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ kind: "image", name, prompt: request.prompt, model: imageModel, size: request.size, quality: request.quality }), { mode: 0o600 });
          return { id, name, mime: "image/png", size: bytes.length };
        });
        return { kind: "image", prompt: request.prompt, model: imageModel, size: request.size, costUsd, items };
      } catch (error) {
        throw error instanceof MediaError ? error : new MediaError("Could not keep the pictures.", costUsd);
      }
    },
  };

  return {
    service,
    /** A picture by id, or null. */
    read: open,
    /** Copies a picture into `<folder>/assets/`, under a plain name and never over a file that is there. */
    use(id: string, folderPath: string, wanted?: string): string {
      const found = open(id);
      if (!found) throw new MediaError("unknown picture");
      if (!existsSync(folderPath)) throw new MediaError("the project folder is not there");
      const assets = path.join(folderPath, "assets");
      if (existsSync(assets) && (lstatSync(assets).isSymbolicLink() || !isInside(canonicalPath(folderPath), canonicalPath(assets)))) throw new MediaError("assets is not a folder inside the project");
      try {
        mkdirSync(assets, { recursive: true });
      } catch {
        throw new MediaError("assets is not a folder inside the project");
      }
      const name = `${safeName(wanted ?? found.item.name).replace(/\.png$/i, "")}.png`;
      const target = path.join(assets, name);
      try {
        writeFileSync(target, found.bytes, { flag: "wx", mode: 0o644 });
      } catch {
        throw new MediaError(`assets/${name} is already there`);
      }
      return target;
    },
    /** Pictures left by pictures that are no longer listed anywhere are kept: they are the user's. */
    list: () => (existsSync(folder) ? readdirSync(folder).filter((file) => file.endsWith(".png")).length : 0),
  };
}
export type MediaFiles = ReturnType<typeof createMedia>;
