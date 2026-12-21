import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type MediaItem, type MediaKind, type MediaSet, recommendedMedia } from "@tandem/core";
import { type ImageRequest, MediaError, type MediaService, type VideoRequest, type VoiceRequest } from "@tandem/agent";
import { apiHosts } from "@tandem/providers";
import { canonicalPath, isInside, redact } from "@tandem/tools";
import { safeName } from "./attachments.ts";

export { MediaError };

/** The models that make pictures and speech. */
export const imageModel: string = recommendedMedia.image;
export const voiceModel: string = recommendedMedia.voice;
const maxFileBytes = 25 * 1024 * 1024;
const maxVideoBytes = 200 * 1024 * 1024;
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// An MP3 starts with an ID3 tag or with a frame header (eleven bits set).
const isMp3 = (bytes: Buffer) => bytes.subarray(0, 3).toString("latin1") === "ID3" || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0);
const isPng = (bytes: Buffer) => bytes.subarray(0, 8).equals(png);
// A movie file is a run of atoms, each with its name at byte 4; most start with ftyp, older QuickTime files with one of the others.
const movieAtoms = ["ftyp", "moov", "mdat", "wide", "free", "skip"];
const isMovie = (bytes: Buffer) => movieAtoms.includes(bytes.subarray(4, 8).toString("latin1"));
/** What each kept kind of file is, by extension. */
const files = {
  png: { kind: "image" as MediaKind, mime: "image/png", valid: isPng, max: maxFileBytes },
  mp3: { kind: "voice" as MediaKind, mime: "audio/mpeg", valid: isMp3, max: maxFileBytes },
  mp4: { kind: "video" as MediaKind, mime: "video/mp4", valid: isMovie, max: maxVideoBytes },
};
type Extension = keyof typeof files;
const extensions = Object.keys(files) as Extension[];
/** The converter that ships with macOS, and the preset each size asks for. */
export const converter = "/usr/bin/avconvert";
const presets = { "720p": "Preset1280x720", "1080p": "Preset1920x1080" } as const;
const clockOf = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

type Exit = { code: number | null; output: string; timedOut: boolean };
/** Runs the converter without a shell, in its own process group so that a stop or a timeout ends it and anything it started. */
function runConverter(binary: string, args: string[], signal: AbortSignal, timeoutMs: number) {
  return new Promise<Exit>((resolve, reject) => {
    signal.throwIfAborted();
    // Nothing from this app's environment goes in: no key can reach it.
    const child = spawn(binary, args, { env: { PATH: "/usr/bin:/bin", TMPDIR: tmpdir() }, detached: true, stdio: ["ignore", "ignore", "pipe"] });
    let output = "";
    let timedOut = false;
    child.stderr.on("data", (chunk: Buffer) => (output = (output + chunk.toString("utf8")).slice(-2000)));
    const kill = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    signal.addEventListener("abort", kill);
    child.on("error", (error) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
      resolve({ code, output, timedOut });
    });
  });
}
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
  /** The program that trims video: macOS's own, unless a test gives another. */
  converter?: string;
  /** How long it may take before it is stopped. */
  convertMs?: number;
  /** The models the user chose for pictures and speech, asked for at each use; otherwise the recommended ones. */
  models?(): { image?: string | undefined; voice?: string | undefined };
};

/** What Tandem made, kept as `<storage>/artifacts/media/<id>.<png|mp3>` with the words that made it beside each. */
export function createMedia({ storageRoot, key, room, fetch: get = fetch, converter: binary = converter, convertMs = 10 * 60_000, models = () => ({}) }: MediaOptions) {
  const imageModelNow = () => models().image ?? imageModel;
  const voiceModelNow = () => models().voice ?? voiceModel;
  const folder = path.join(storageRoot, "artifacts", "media");
  const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  const estimate = (request: ImageRequest) => ({
    usd: request.count * ((outputTokens[request.quality][sizeIndex[request.size]] * perMillion.imageOut) / 1e6) + (request.prompt.length / 4) * (perMillion.textIn / 1e6),
    model: imageModelNow(),
  });
  const costOf = (usage: Usage | undefined, request: ImageRequest) => {
    if (usage?.output_tokens === undefined) return estimate(request).usd;
    const details = usage.input_tokens_details;
    const text = details?.text_tokens ?? usage.input_tokens ?? 0;
    return (usage.output_tokens * perMillion.imageOut + text * perMillion.textIn + (details?.image_tokens ?? 0) * perMillion.imageIn) / 1e6;
  };
  const speechCost = (request: VoiceRequest) => (request.text.length / 1000) * voicePerThousand;

  /** The file, opened without following a link and without waiting on a pipe, and only if it is what it says. */
  function open(id: string): { item: MediaItem; bytes: Buffer; prompt: string; extension: Extension; voice?: string } | null {
    if (!idPattern.test(id)) return null;
    for (const extension of extensions) {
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
        if (!stats.isFile() || stats.size > files[extension].max) return null;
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

  function keep(bytes: Buffer, extension: Extension, note: Record<string, unknown>): { id: string; size: number } {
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
      if (kind === "video") return existsSync(binary) ? null : "Trimming video needs the converter that comes with macOS (avconvert), and it is not on this computer.";
      const voice = kind === "voice";
      if (!key(voice ? "elevenlabs" : "openai")) return voice ? "There is no ElevenLabs key yet: add one under Settings, then Providers, to record speech." : "There is no OpenAI key yet: add one under Settings, then Agents, to make pictures.";
      if (!room(usd)) return "This would pass today's spend limit. Raise the limit in Settings, or ask for less.";
      return null;
    },
    estimateImages: estimate,
    estimateVoice: (request) => ({ usd: speechCost(request), model: voiceModelNow() }),
    async images(request, signal): Promise<MediaSet> {
      const secret = key("openai");
      if (!secret) throw new MediaError("There is no OpenAI key yet.");
      let reply: Reply = {};
      await call("OpenAI", secret, signal, async (aborts) => {
        const response = await get(`${apiHosts.openai}/images/generations`, {
          method: "POST",
          headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
          body: JSON.stringify({ model: imageModelNow(), prompt: request.prompt, n: request.count, size: request.size, quality: request.quality, output_format: "png" }),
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
          const { id, size } = keep(bytes, "png", { name, prompt: request.prompt, model: imageModelNow(), size: request.size, quality: request.quality });
          return { id, name, mime: "image/png", size };
        });
        return { kind: "image", prompt: request.prompt, model: imageModelNow(), size: request.size, costUsd, items };
      } catch (error) {
        throw error instanceof MediaError ? error : new MediaError("Could not keep the pictures.", costUsd);
      }
    },
    async trim(request: VideoRequest, signal): Promise<MediaSet> {
      const source = request.source;
      if (!/\.(mov|mp4|m4v)$/i.test(source)) throw new MediaError("Only .mov, .mp4 and .m4v files can be trimmed.");
      // Opened without following a link and without waiting on a pipe; only a real movie file goes to the converter.
      let handle: number;
      try {
        handle = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      } catch {
        throw new MediaError("That video could not be opened.");
      }
      try {
        const head = Buffer.alloc(8);
        if (!fstatSync(handle).isFile() || readSync(handle, head, 0, 8, 0) < 8 || !isMovie(head)) throw new MediaError("That file is not a video this can trim.");
      } finally {
        closeSync(handle);
      }
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const id = randomUUID();
      const output = path.join(folder, `${id}.mp4`);
      let exit: Exit;
      try {
        exit = await runConverter(binary, ["--preset", presets[request.preset], "--source", source, "--output", output, "--start", String(request.start), "--duration", String(request.duration)], signal, convertMs);
      } catch (error) {
        if (signal.aborted) throw error;
        throw new MediaError("The converter could not start.");
      }
      // A stop is passed on, and leaves nothing behind.
      if (signal.aborted) {
        rmSync(output, { force: true });
        signal.throwIfAborted();
      }
      const size = existsSync(output) ? lstatSync(output).size : 0;
      const done = Buffer.alloc(8);
      if (size >= 8 && size <= maxVideoBytes) {
        const made = openSync(output, constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          readSync(made, done, 0, 8, 0);
        } finally {
          closeSync(made);
        }
      }
      if (exit.timedOut || exit.code !== 0 || size < 8 || size > maxVideoBytes || !isMovie(done)) {
        rmSync(output, { force: true });
        const why = exit.timedOut ? "it ran out of time" : size > maxVideoBytes ? "the clip is over 200 MB: pick a shorter range or 720p" : exit.code !== 0 ? `it said ${redact(exit.output.trim().split("\n").at(-1)!, []).slice(0, 200) || `exit ${exit.code}`}` : "it did not make a video";
        throw new MediaError(`The video could not be trimmed: ${why}.`);
      }
      const base = path.basename(source).replace(/\.[^.]*$/, "");
      const name = `${safeName(base)}-${request.start}s-${request.duration}s.mp4`;
      const label = `${clockOf(request.start)} in · ${request.duration} s clip · ${clockOf(request.start + request.duration)} out · ${request.preset}`;
      writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ kind: "video", name, prompt: path.basename(source), model: `avconvert ${presets[request.preset]}`, size: label }), { mode: 0o600 });
      return { kind: "video", prompt: path.basename(source), model: `avconvert ${presets[request.preset]}`, size: label, costUsd: 0, items: [{ id, name, mime: "video/mp4", size }] };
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
          body: JSON.stringify({ text: request.text, model_id: voiceModelNow() }),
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
        const { id, size } = keep(bytes, "mp3", { name, prompt: request.text, model: voiceModelNow(), voice: voice.name });
        return { kind: "voice", prompt: request.text, model: voiceModelNow(), size: "mp3 44.1 kHz 128 kbps", costUsd, voice: voice.name, items: [{ id, name, mime: "audio/mpeg", size }] };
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
      const name = `${safeName(wanted ?? found.item.name).replace(/\.(png|mp3|mp4)$/i, "")}.${found.extension}`;
      const target = path.join(assets, name);
      try {
        writeFileSync(target, found.bytes, { flag: "wx", mode: 0o644 });
      } catch {
        throw new MediaError(`assets/${name} is already there`);
      }
      return target;
    },
    /**
     * Removes pictures, recordings and clips made more than `days` days before `now`, and the words kept beside each
     * (judged by the media file, so the two go together). Copies saved to a project's assets are separate files and
     * stay. Returns how many pictures, recordings and clips went, or would go when `dryRun` is set.
     */
    sweep(days: number, now: number, dryRun = false): number {
      // Nothing goes unless a time was chosen, and never through a link to another folder.
      if (!(days > 0) || !existsSync(folder) || !lstatSync(folder).isDirectory()) return 0;
      const cutoff = now - days * 86_400_000;
      const older = (file: string) => {
        try {
          const stats = lstatSync(path.join(folder, file));
          return stats.isFile() && stats.mtimeMs < cutoff;
        } catch {
          // Gone between listing and looking: nothing to remove. A race that a test cannot cause on purpose.
          /* v8 ignore next -- @preserve */
          return false;
        }
      };
      const names = readdirSync(folder);
      const named = (kind: readonly string[]) => names.flatMap((file) => {
        const { name, ext } = path.parse(file);
        return idPattern.test(name) && kind.includes(ext) ? [{ file, name }] : [];
      });
      const media = named([".png", ".mp3", ".mp4"]);
      let removed = 0;
      for (const { file, name } of media) {
        if (!older(file)) continue;
        removed += 1;
        if (!dryRun) {
          rmSync(path.join(folder, file), { force: true });
          rmSync(path.join(folder, `${name}.json`), { force: true });
        }
      }
      // Words left without a picture are cleared on their own age.
      for (const { file, name } of named([".json"])) {
        if (!dryRun && !media.some((each) => each.name === name) && older(file)) rmSync(path.join(folder, file), { force: true });
      }
      return removed;
    },
    /** What is kept is the user's, and stays whether or not a chat still shows it. */
    list: () => (existsSync(folder) ? readdirSync(folder).filter((file) => /\.(png|mp3|mp4)$/.test(file)).length : 0),
  };
}
export type MediaFiles = ReturnType<typeof createMedia>;
