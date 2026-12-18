import { randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { MediaItem, MediaKind, MediaSet } from "@tandem/core";
import { type ImageRequest, MediaError, type MediaService, type VoiceRequest } from "@tandem/agent";
import { apiHosts } from "@tandem/providers";
import { canonicalPath, isInside, redact } from "@tandem/tools";
import { safeName } from "./attachments.ts";

export { MediaError };

/** The models that make pictures and speech. */
export const imageModel = "gpt-image-2.6-flare";
export const voiceModel = "eleven_multilingual_v2";
const maxFileBytes = 25 * 1024 * 1024;
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// An MP3 starts with an ID3 tag or with a frame header (eleven bits set).
const isMp3 = (bytes: Buffer) => bytes.subarray(0, 3).toString("latin1") === "ID3" || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0);
const isPng = (bytes: Buffer) => bytes.subarray(0, 8).equals(png);
/** What each kept kind of file is, by extension. */
const files = {
  png: { kind: "image" as MediaKind, mime: "image/png", valid: isPng },
  mp3: { kind: "voice" as MediaKind, mime: "audio/mpeg", valid: isMp3 },
};
// shortcut: list prices as read on 2026-12-18 (OpenAI per million tokens, ElevenLabs per thousand characters); an
// estimate is shown before every call. OpenAI's real cost comes from the reply's token counts; ElevenLabs sends none,
// so its estimate is what is recorded. Update these when the prices change.
const perMillion = { textIn: 5, imageIn: 8, imageOut: 30 };
const voicePerThousand = 0.08;
// Output tokens for one picture at low, medium and high quality: square, portrait, landscape.
const outputTokens = { low: [272, 408, 400], medium: [1056, 1584, 1568], high: [4160, 6240, 6208] } as const;
const sizeIndex = { "1024x1024": 0, "1024x1536": 1, "1536x1024": 2 } as const;

type Usage = { input_tokens?: number; output_tokens?: number; input_tokens_details?: { text_tokens?: number; image_tokens?: number } };
type Reply = { data?: { b64_json?: string }[]; usage?: Usage; error?: { message?: string } };

export type MediaOptions = {
  storageRoot: string;
  /** The key of the provider that makes this kind, asked for at each use. */
  key(provider: "openai" | "elevenlabs"): string | undefined;
  /** Whether the day's spend limit leaves room for `usd` more. */
  room(usd: number): boolean;
  fetch?: typeof fetch;
};

/** What Tandem made, kept as `<storage>/artifacts/media/<id>.<png|mp3>` with the words that made it beside each. */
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
  const speechCost = (request: VoiceRequest) => (request.text.length / 1000) * voicePerThousand;

  /** The file, opened without following a link and without waiting on a pipe, and only if it is what it says. */
  function open(id: string): { item: MediaItem; bytes: Buffer; prompt: string; extension: "png" | "mp3"; voice?: string } | null {
    if (!idPattern.test(id)) return null;
    for (const extension of ["png", "mp3"] as const) {
      const file = path.join(folder, `${id}.${extension}`);
      if (!existsSync(file)) continue;
      let handle: number;
      try {
        handle = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      } catch {
        return null;
      }
      try {
        const stats = fstatSync(handle);
        if (!stats.isFile() || stats.size > maxFileBytes) return null;
        const bytes = readFileSync(handle);
        if (!files[extension].valid(bytes)) return null;
        const note = (() => {
          try {
            return JSON.parse(readFileSync(path.join(folder, `${id}.json`), "utf8")) as { name?: string; prompt?: string; voice?: string };
          } catch {
            return {};
          }
        })();
        const item = { id, name: safeName(note.name ?? `${id}.${extension}`), mime: files[extension].mime, size: bytes.length };
        return { item, bytes, prompt: String(note.prompt ?? ""), extension, ...(typeof note.voice === "string" ? { voice: note.voice } : {}) };
      } finally {
        closeSync(handle);
      }
    }
    return null;
  }

  function keep(bytes: Buffer, extension: "png" | "mp3", note: Record<string, unknown>): { id: string; size: number } {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    writeFileSync(path.join(folder, `${id}.${extension}`), bytes, { mode: 0o600 });
    writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ kind: files[extension].kind, ...note }), { mode: 0o600 });
    return { id, size: bytes.length };
  }
  const stemOf = (words: string) => safeName(words.split(/\s+/).slice(0, 4).join(" ")).replace(/\s+/g, "-").toLowerCase();

  /** A call to a provider: the key goes only there, a redirect is an error, and what it says back is cleaned of the key. */
  async function call(provider: string, secret: string, signal: AbortSignal, send: (signal: AbortSignal) => Promise<Response>) {
    try {
      return await send(AbortSignal.any([signal, AbortSignal.timeout(300_000)]));
    } catch (error) {
      if (error instanceof MediaError) throw new MediaError(redact(error.message, [secret]));
      if (signal.aborted) throw error;
      throw new MediaError(`Could not reach ${provider}.`);
    }
  }

  const service: MediaService = {
    blocked(usd, kind = "image") {
      const voice = kind === "voice";
      if (!key(voice ? "elevenlabs" : "openai")) return voice ? "There is no ElevenLabs key yet: add one under Settings, then Providers, to record speech." : "There is no OpenAI key yet: add one under Settings, then Agents, to make pictures.";
      if (!room(usd)) return "This would pass today's spend limit. Raise the limit in Settings, or ask for less.";
      return null;
    },
    estimateImages: estimate,
    estimateVoice: (request) => ({ usd: speechCost(request), model: voiceModel }),
    async images(request, signal): Promise<MediaSet> {
      const secret = key("openai");
      if (!secret) throw new MediaError("There is no OpenAI key yet.");
      let reply: Reply = {};
      await call("OpenAI", secret, signal, async (aborts) => {
        const response = await get(`${apiHosts.openai}/images/generations`, {
          method: "POST",
          headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
          body: JSON.stringify({ model: imageModel, prompt: request.prompt, n: request.count, size: request.size, quality: request.quality, output_format: "png" }),
          redirect: "error",
          signal: aborts,
        });
        reply = (await response.json().catch(() => ({}))) as Reply;
        if (!response.ok) throw new MediaError(`OpenAI said ${response.status}: ${String(reply.error?.message ?? "no reason given").slice(0, 300)}`);
        return response;
      });
      // OpenAI has billed for this reply, so a failure from here on still carries its cost.
      const costUsd = costOf(reply.usage, request);
      try {
        // Only as many as were asked for are kept.
        const made = (reply.data ?? []).flatMap((each) => (typeof each.b64_json === "string" ? [Buffer.from(each.b64_json, "base64")] : [])).slice(0, request.count);
        if (made.length === 0 || made.some((bytes) => bytes.length > maxFileBytes || !isPng(bytes))) throw new MediaError("OpenAI did not send pictures this can show.", costUsd);
        const stem = stemOf(request.prompt);
        const items = made.map((bytes, index): MediaItem => {
          const name = `${stem}-${index + 1}.png`;
          const { id, size } = keep(bytes, "png", { name, prompt: request.prompt, model: imageModel, size: request.size, quality: request.quality });
          return { id, name, mime: "image/png", size };
        });
        return { kind: "image", prompt: request.prompt, model: imageModel, size: request.size, costUsd, items };
      } catch (error) {
        throw error instanceof MediaError ? error : new MediaError("Could not keep the pictures.", costUsd);
      }
    },
    async voice(request, signal): Promise<MediaSet> {
      const secret = key("elevenlabs");
      if (!secret) throw new MediaError("There is no ElevenLabs key yet.");
      // Asking for the voices is free; the one asked for must be on the account, or the first one is used.
      let chosen: { id: string; name: string } | undefined;
      await call("ElevenLabs", secret, signal, async (aborts) => {
        const response = await get(`${apiHosts.elevenlabs}/v2/voices?page_size=100`, { headers: { "xi-api-key": secret }, redirect: "error", signal: aborts });
        const body = (await response.json().catch(() => ({}))) as { voices?: { voice_id?: string; name?: string }[] };
        if (!response.ok) throw new MediaError(`ElevenLabs said ${response.status} when listing voices.`);
        const all = (body.voices ?? []).flatMap((each) => (each.voice_id && each.name ? [{ id: each.voice_id, name: each.name }] : []));
        chosen = request.voice ? all.find((each) => each.name.toLowerCase() === request.voice!.toLowerCase()) : all[0];
        if (!chosen) throw new MediaError(request.voice ? `There is no voice called "${request.voice.slice(0, 80)}" on this ElevenLabs account.` : "This ElevenLabs account has no voices.");
        return response;
      });
      const voice = chosen!;
      const costUsd = speechCost(request);
      let spoken: Response | undefined;
      await call("ElevenLabs", secret, signal, async (aborts) => {
        const response = await get(`${apiHosts.elevenlabs}/v1/text-to-speech/${encodeURIComponent(voice.id)}?output_format=mp3_44100_128`, {
          method: "POST",
          headers: { "xi-api-key": secret, "content-type": "application/json", accept: "audio/mpeg" },
          body: JSON.stringify({ text: request.text, model_id: voiceModel }),
          redirect: "error",
          signal: aborts,
        });
        if (!response.ok) {
          const said = (await response.json().catch(() => ({}))) as { detail?: { message?: string } | string };
          throw new MediaError(`ElevenLabs said ${response.status}: ${String(typeof said.detail === "string" ? said.detail : (said.detail?.message ?? "no reason given")).slice(0, 300)}`);
        }
        spoken = response;
        return response;
      });
      // The recording was billed, so a failure from here on, reading the body included, still carries its cost.
      try {
        const bytes = Buffer.from(await spoken!.arrayBuffer());
        if (bytes.length === 0 || bytes.length > maxFileBytes || !isMp3(bytes)) throw new MediaError("ElevenLabs did not send a recording this can play.", costUsd);
        const name = `${stemOf(request.text)}.mp3`;
        const { id, size } = keep(bytes, "mp3", { name, prompt: request.text, model: voiceModel, voice: voice.name });
        return { kind: "voice", prompt: request.text, model: voiceModel, size: "mp3 44.1 kHz 128 kbps", costUsd, voice: voice.name, items: [{ id, name, mime: "audio/mpeg", size }] };
      } catch (error) {
        throw error instanceof MediaError ? error : new MediaError("Could not keep the recording.", costUsd);
      }
    },
  };

  return {
    service,
    /** A picture or recording by id, or null. */
    read: open,
    /** Copies it into `<folder>/assets/`, under a plain name and never over a file that is there. */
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
      const name = `${safeName(wanted ?? found.item.name).replace(/\.(png|mp3)$/i, "")}.${found.extension}`;
      const target = path.join(assets, name);
      try {
        writeFileSync(target, found.bytes, { flag: "wx", mode: 0o644 });
      } catch {
        throw new MediaError(`assets/${name} is already there`);
      }
      return target;
    },
    /** What is kept is the user's, and stays whether or not a chat still shows it. */
    list: () => (existsSync(folder) ? readdirSync(folder).filter((file) => /\.(png|mp3)$/.test(file)).length : 0),
  };
}
export type MediaFiles = ReturnType<typeof createMedia>;
