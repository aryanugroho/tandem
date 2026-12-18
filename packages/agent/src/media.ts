import { randomUUID } from "node:crypto";
import type { AgentEvent, Answer, MediaSet, Tool } from "@tandem/core";

export const imageSizes = ["1024x1024", "1536x1024", "1024x1536"] as const;
export const imageQualities = ["low", "medium", "high"] as const;
/** A request that could not be finished. `costUsd` is what a reply already billed before it failed. */
export class MediaError extends Error {
  costUsd: number;
  constructor(message: string, costUsd = 0) {
    super(message);
    this.costUsd = costUsd;
  }
}
export const maxImages = 4;
export const maxPromptChars = 4000;
export type ImageRequest = { prompt: string; count: number; size: (typeof imageSizes)[number]; quality: (typeof imageQualities)[number] };

/** What makes the pictures. It lives in the daemon, which holds the key. */
export type MediaService = {
  /** Why nothing can be made now (no key, the day's limit), or null. `usd` is what the request is expected to cost. */
  blocked(usd: number): string | null;
  estimateImages(request: ImageRequest): { usd: number; model: string };
  images(request: ImageRequest, signal: AbortSignal): Promise<MediaSet>;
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

/** Makes pictures on the user's own key. Every call costs money, so every call asks first, with the price. */
export function imageTool(options: { media: MediaService; emit(threadId: string | null, event: AgentEvent): void; approve(id: string, signal?: AbortSignal): Promise<Answer> }): Tool {
  const { media, emit, approve } = options;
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
      const { usd, model } = media.estimateImages(request);
      const why = media.blocked(usd);
      if (why) throw new Error(why);
      const approvalId = randomUUID();
      emit(null, {
        type: "approval",
        approvalId,
        tool: "generate_images",
        path: "OpenAI images",
        reason: "making pictures costs money on your key",
        preview: `${request.count} ${request.count === 1 ? "image" : "images"} · ${request.size} · ${request.quality} · about $${usd.toFixed(2)} on ${model}\n\n${request.prompt}`,
      });
      const answer = await approve(approvalId, signal);
      emit(null, { type: "approval-answer", approvalId, answer });
      if (answer === "deny") throw new Error("the user did not want these made");
      // The card may have waited a long time, so the day's limit is looked at again.
      const late = media.blocked(usd);
      if (late) throw new Error(late);
      const set = await media.images(request, signal).catch((error: unknown) => {
        // A reply that was billed counts, even when what came with it could not be kept.
        if (error instanceof MediaError && error.costUsd > 0) emit(null, { type: "usage", inputTokens: 0, outputTokens: 0, cost: error.costUsd });
        throw error;
      });
      emit(null, { type: "media", set });
      // Counted with the day's other spending.
      emit(null, { type: "usage", inputTokens: 0, outputTokens: 0, cost: set.costUsd });
      return `Made ${set.items.length} ${set.items.length === 1 ? "image" : "images"} for $${set.costUsd.toFixed(2)}: ${set.items.map((each) => each.name).join(", ")}. The user sees them in the chat.`;
    },
  };
}
