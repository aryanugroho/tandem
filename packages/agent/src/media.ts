import { randomUUID } from "node:crypto";
import type { AgentEvent, Answer, MediaKind, MediaSet, Tool } from "@tandem/core";

/** A request that could not be finished. `costUsd` is what a reply already billed before it failed. */
export class MediaError extends Error {
  costUsd: number;
  constructor(message: string, costUsd = 0) {
    super(message);
    this.costUsd = costUsd;
  }
}

export const imageSizes = ["1024x1024", "1536x1024", "1024x1536"] as const;
export const imageQualities = ["low", "medium", "high"] as const;
export const maxImages = 4;
export const maxPromptChars = 4000;
export const maxSpeechChars = 5000;
export type ImageRequest = { prompt: string; count: number; size: (typeof imageSizes)[number]; quality: (typeof imageQualities)[number] };
export type VoiceRequest = { text: string; voice?: string };
export const videoPresets = ["720p", "1080p"] as const;
/** `source` is a file the policy already allowed; times are in seconds. */
export type VideoRequest = { source: string; start: number; duration: number; preset: (typeof videoPresets)[number] };
export const maxClipSeconds = 600;

/** What makes the pictures and recordings. It lives in the daemon, which holds the keys. */
export type MediaService = {
  /** Why nothing can be made now (no key, the day's limit), or null. `usd` is what the request is expected to cost. */
  blocked(usd: number, kind?: MediaKind): string | null;
  estimateImages(request: ImageRequest): { usd: number; model: string };
  images(request: ImageRequest, signal: AbortSignal): Promise<MediaSet>;
  estimateVoice(request: VoiceRequest): { usd: number; model: string };
  voice(request: VoiceRequest, signal: AbortSignal): Promise<MediaSet>;
  trim(request: VideoRequest, signal: AbortSignal): Promise<MediaSet>;
};

function parseImages(input: unknown): ImageRequest {
  const { prompt, count, size, quality } = (input ?? {}) as Record<string, unknown>;
  const words = typeof prompt === "string" ? prompt.trim() : "";
  const found = (list: readonly string[], value: unknown, fallback: string) => (value === undefined ? fallback : list.find((each) => each === value));
  const picked = { size: found(imageSizes, size, "1536x1024"), quality: found(imageQualities, quality, "medium") };
  const many = count === undefined ? 1 : count;
  if (words === "" || words.length > maxPromptChars || typeof many !== "number" || !Number.isInteger(many) || many < 1 || many > maxImages || !picked.size || !picked.quality) {
    throw new Error(`give a prompt of up to ${maxPromptChars} characters, a count from 1 to ${maxImages}, a size (${imageSizes.join(", ")}) and a quality (${imageQualities.join(", ")})`);
  }
  return { prompt: words, count: many, size: picked.size as ImageRequest["size"], quality: picked.quality as ImageRequest["quality"] };
}

function parseVoice(input: unknown): VoiceRequest {
  const { text, voice } = (input ?? {}) as Record<string, unknown>;
  const words = typeof text === "string" ? text.trim() : "";
  const named = typeof voice === "string" ? voice.trim() : voice === undefined ? "" : null;
  if (words === "" || words.length > maxSpeechChars || named === null || named.length > 80) {
    throw new Error(`give the words to speak (up to ${maxSpeechChars} characters) and, if you want one, a voice name of up to 80 characters`);
  }
  return { text: words, ...(named ? { voice: named } : {}) };
}

function parseVideo(input: unknown, standard: VideoRequest["preset"]): { path: string; start: number; duration: number; preset: VideoRequest["preset"] } {
  const { path, start, duration, preset } = (input ?? {}) as Record<string, unknown>;
  const seconds = (value: unknown, least: number) => (typeof value === "number" && Number.isFinite(value) && value >= least && value <= 86_400 ? Math.round(value * 100) / 100 : null);
  const from = seconds(start ?? 0, 0);
  const length = seconds(duration, 0.1);
  const size = preset === undefined ? standard : videoPresets.find((each) => each === preset);
  if (typeof path !== "string" || path === "" || from === null || length === null || length > maxClipSeconds || !size) {
    throw new Error(`give the video's path, a start in seconds, a length from 0.1 to ${maxClipSeconds} seconds and optionally a size (${videoPresets.join(", ")})`);
  }
  return { path, start: from, duration: length, preset: size };
}

type Paid = {
  media: MediaService;
  emit(threadId: string | null, event: AgentEvent): void;
  approve(id: string, signal?: AbortSignal): Promise<Answer>;
};

/**
 * Every paid call asks first, with the price. The estimate is checked against the day's limit before the card and
 * again after it, since the card can wait; a reply that was billed counts even when its files could not be kept.
 */
async function paid(options: Paid, signal: AbortSignal, ask: { kind: MediaKind; tool: string; where: string; reason: string; preview: string; usd: number }, make: () => Promise<MediaSet>) {
  const { media, emit, approve } = options;
  const why = media.blocked(ask.usd, ask.kind);
  if (why) throw new Error(why);
  const approvalId = randomUUID();
  emit(null, { type: "approval", approvalId, tool: ask.tool, path: ask.where, reason: ask.reason, preview: ask.preview });
  const answer = await approve(approvalId, signal);
  emit(null, { type: "approval-answer", approvalId, answer });
  if (answer === "deny") throw new Error("the user did not want this made");
  const late = media.blocked(ask.usd, ask.kind);
  if (late) throw new Error(late);
  const set = await make().catch((error: unknown) => {
    if (error instanceof MediaError && error.costUsd > 0) emit(null, { type: "usage", inputTokens: 0, outputTokens: 0, cost: error.costUsd });
    throw error;
  });
  emit(null, { type: "media", set });
  // Counted with the day's other spending.
  emit(null, { type: "usage", inputTokens: 0, outputTokens: 0, cost: set.costUsd });
  return set;
}

/** Makes pictures on the user's own key. */
export function imageTool(options: Paid): Tool {
  return {
    name: "generate_images",
    description:
      "Make up to 4 pictures from a prompt, on the user's OpenAI key. The user approves each request with its price and sees the pictures themselves; you do not see them, so do not describe what is in them.",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", maxLength: maxPromptChars },
        count: { type: "integer", minimum: 1, maximum: maxImages },
        size: { type: "string", enum: [...imageSizes] },
        quality: { type: "string", enum: [...imageQualities] },
      },
      required: ["prompt"],
    },
    async run(input, signal) {
      const request = parseImages(input);
      const { usd, model } = options.media.estimateImages(request);
      const preview = `${request.count} ${request.count === 1 ? "image" : "images"} · ${request.size} · ${request.quality} · about $${usd.toFixed(2)} on ${model}\n\n${request.prompt}`;
      const set = await paid(options, signal, { kind: "image", tool: "generate_images", where: "OpenAI images", reason: "making pictures costs money on your key", preview, usd }, () => options.media.images(request, signal));
      return `Made ${set.items.length} ${set.items.length === 1 ? "image" : "images"} for $${set.costUsd.toFixed(2)}: ${set.items.map((each) => each.name).join(", ")}. The user sees them in the chat.`;
    },
  };
}

/** Speaks a script on the user's own ElevenLabs key. */
export function voiceTool(options: Paid): Tool {
  return {
    name: "generate_voice",
    description:
      "Record a script as speech, on the user's ElevenLabs key. The user approves each request with its price and listens to it themselves; you do not hear it. Name a voice only if the user did.",
    parameters: {
      type: "object",
      properties: { text: { type: "string", maxLength: maxSpeechChars }, voice: { type: "string", maxLength: 80 } },
      required: ["text"],
    },
    async run(input, signal) {
      const request = parseVoice(input);
      const { usd, model } = options.media.estimateVoice(request);
      const preview = `${request.text.length} characters · ${request.voice ?? "the first voice on your account"} · about $${usd.toFixed(2)} on ${model}\n\n${request.text}`;
      const set = await paid(options, signal, { kind: "voice", tool: "generate_voice", where: "ElevenLabs", reason: "a recording costs money on your key", preview, usd }, () => options.media.voice(request, signal));
      return `Recorded ${set.items[0]!.name} for $${set.costUsd.toFixed(2)} in the voice ${set.voice ?? "of the account"}. The user hears it in the chat.`;
    },
  };
}

/** Cuts a clip out of a video the user has in the project, with the converter that comes with macOS. It costs nothing, and still asks. */
export function videoTool(options: Paid & { resolve(path: string): string; /** The size the user prefers when the request names none. */ preset?: VideoRequest["preset"] | undefined }): Tool {
  return {
    name: "trim_video",
    description:
      "Cut a clip (a start and a length in seconds) out of a .mov, .mp4 or .m4v file in the project, at 720p or 1080p. The user approves it and watches the clip themselves; you do not see it. It costs nothing.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" }, start: { type: "number", minimum: 0 }, duration: { type: "number", minimum: 0.1, maximum: maxClipSeconds }, preset: { type: "string", enum: [...videoPresets] } },
      required: ["path", "duration"],
    },
    async run(input, signal) {
      const parsed = parseVideo(input, options.preset ?? "1080p");
      // Which file it may be is the policy's to say, the same as for reading.
      const source = options.resolve(parsed.path);
      const request: VideoRequest = { source, start: parsed.start, duration: parsed.duration, preset: parsed.preset };
      // The card names the file that will really be read, not the words the model used for it.
      const preview = `${request.duration} s from ${request.start} s · ${request.preset} · makes a new file, no cost\n\n${source}`;
      // The card can wait, so the file is checked again just before it is used.
      const set = await paid(options, signal, { kind: "video", tool: "trim_video", where: "macOS video converter", reason: "this runs macOS's converter on your file and keeps a new video", preview, usd: 0 }, () => options.media.trim({ ...request, source: options.resolve(parsed.path) }, signal));
      return `Trimmed ${set.items[0]!.name} (${set.size}). The user watches it in the chat.`;
    },
  };
}

