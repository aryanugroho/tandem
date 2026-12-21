import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type AgentEvent, defaultPermissions, type MediaSet } from "@tandem/core";
import { ensureStorage, openStore } from "@tandem/store";
import { defaultBotRules } from "@tandem/tools";
import { afterAll, describe, expect, it, vi } from "vitest";
import { MediaError, type MediaService, runTurn, type TurnOptions, videoTool } from "../src/index.ts";
import { callTool, fakeProvider, say } from "./fake.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-media-")));
const storageRoot = ensureStorage(path.join(root, "Tandem"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const take: MediaSet = {
  kind: "voice",
  prompt: "Hello there. Welcome.",
  model: "voice-model",
  size: "mp3",
  costUsd: 0.002,
  voice: "Narrator",
  items: [{ id: "v", name: "hello-there.mp3", mime: "audio/mpeg", size: 10 }],
};
const clip: MediaSet = {
  kind: "video",
  prompt: "demo.mov",
  model: "avconvert Preset1920x1080",
  size: "0:42 in · 15 s clip · 0:57 out · 1080p",
  costUsd: 0,
  items: [{ id: "c", name: "demo-42s-15s.mp4", mime: "video/mp4", size: 10 }],
};
const set: MediaSet = {
  kind: "image",
  prompt: "a quiet harbour",
  model: "image-model",
  size: "1536x1024",
  costUsd: 0.08,
  items: [
    { id: "a", name: "harbour-1.png", mime: "image/png", size: 10 },
    { id: "b", name: "harbour-2.png", mime: "image/png", size: 10 },
  ],
};

function setup(media: Partial<MediaService> = {}, answer: "once" | "deny" = "once", permissions?: TurnOptions["permissions"], agents?: TurnOptions["agents"]) {
  const service: MediaService = {
    blocked: vi.fn(() => null),
    estimateImages: vi.fn((request) => ({ usd: request.count * 0.04, model: "image-model" })),
    images: vi.fn(async () => set),
    estimateVoice: vi.fn((request) => ({ usd: request.text.length * 0.0001, model: "voice-model" })),
    voice: vi.fn(async () => take),
    trim: vi.fn(async () => clip),
    ...media,
  };
  const store = openStore(":memory:");
  const session = store.createSession(null);
  const events: AgentEvent[] = [];
  const outputs = () => store.messages(session.id).flatMap((message) => (message.role === "tool" ? [message.output] : []));
  const run = (calls: ReturnType<typeof callTool>) => {
    const fake = fakeProvider([calls, say("done")]);
    const options: TurnOptions = {
      store,
      provider: fake.provider,
      storageRoot,
      sessionId: session.id,
      text: "make some pictures",
      signal: new AbortController().signal,
      approve: async () => answer,
      emit: (_, event) => events.push(event),
      media: service,
      ...(permissions ? { permissions } : {}),
      ...(agents ? { agents } : {}),
    };
    return runTurn(options).then(() => fake);
  };
  return { service, events, outputs, run };
}

describe("the generate_images tool", () => {
  it("asks first with the price and the words, makes the pictures, shows them and counts what they cost", async () => {
    const { service, events, outputs, run } = setup();
    const fake = await run(callTool("generate_images", { prompt: "  a quiet harbour  ", count: 2, size: "1536x1024", quality: "high" }));
    expect(fake.requests[0]!.tools.map((tool) => tool.name)).toContain("generate_images");
    const asked = events.find((event) => event.type === "approval") as Extract<AgentEvent, { type: "approval" }>;
    expect(asked).toMatchObject({ tool: "generate_images", path: "OpenAI images" });
    expect(asked.preview).toBe("2 images · 1536x1024 · high · about $0.08 on image-model\n\na quiet harbour");
    expect(service.images).toHaveBeenCalledWith({ prompt: "a quiet harbour", count: 2, size: "1536x1024", quality: "high" }, expect.any(AbortSignal));
    expect(events).toContainEqual({ type: "media", set });
    expect(events).toContainEqual({ type: "usage", inputTokens: 0, outputTokens: 0, cost: 0.08 });
    expect(outputs()[0]).toBe("Made 2 images for $0.08: harbour-1.png, harbour-2.png. The user sees them in the chat.");
  });

  it("uses one landscape picture of medium quality when only the words are given, and says one as one", async () => {
    const { service, outputs, run } = setup({ images: vi.fn(async () => ({ ...set, items: [set.items[0]!] })) });
    await run(callTool("generate_images", { prompt: "a harbour" }));
    expect(service.estimateImages).toHaveBeenCalledWith({ prompt: "a harbour", count: 1, size: "1536x1024", quality: "medium" });
    const asked = (service.images as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(asked).toBe(1);
    expect(outputs()[0]).toContain("Made 1 image for");
  });

  it("makes nothing when the user says no, and tells the model so", async () => {
    const { service, events, outputs, run } = setup({}, "deny");
    await run(callTool("generate_images", { prompt: "a harbour" }));
    expect(service.images).not.toHaveBeenCalled();
    expect(events.some((event) => event.type === "media")).toBe(false);
    expect(outputs()[0]).toContain("the user did not want this made");
  });

  it("counts what a billed reply cost even when its pictures could not be kept", async () => {
    const { events, outputs, run } = setup({ images: vi.fn(async () => { throw new MediaError("OpenAI did not send pictures this can show.", 0.05); }) });
    await run(callTool("generate_images", { prompt: "a harbour" }));
    expect(events).toContainEqual({ type: "usage", inputTokens: 0, outputTokens: 0, cost: 0.05 });
    expect(outputs()[0]).toContain("did not send pictures");
    const free = setup({ images: vi.fn(async () => { throw new MediaError("nothing billed"); }) });
    await free.run(callTool("generate_images", { prompt: "a harbour" }));
    expect(free.events.some((event) => event.type === "usage")).toBe(false);
    const plain = setup({ images: vi.fn(async () => { throw new Error("offline"); }) });
    await plain.run(callTool("generate_images", { prompt: "a harbour" }));
    expect(plain.events.some((event) => event.type === "usage")).toBe(false);
  });

  it("looks at the limit again after the card was answered", async () => {
    const blocked = vi.fn().mockReturnValueOnce(null).mockReturnValueOnce("This would pass today's spend limit.");
    const { service, outputs, run } = setup({ blocked });
    await run(callTool("generate_images", { prompt: "a harbour" }));
    expect(service.images).not.toHaveBeenCalled();
    expect(outputs()[0]).toContain("pass today's spend limit");
  });

  it("does not even ask when there is no key or no room under the limit", async () => {
    const { events, outputs, run } = setup({ blocked: vi.fn(() => "There is no OpenAI key yet.") });
    await run(callTool("generate_images", { prompt: "a harbour" }));
    expect(events.some((event) => event.type === "approval")).toBe(false);
    expect(outputs()[0]).toContain("There is no OpenAI key yet.");
  });

  it("refuses a request that is empty, too long, too many or of a size it does not know", async () => {
    for (const bad of [{ prompt: "" }, { prompt: "x".repeat(4001) }, { prompt: "a", count: 5 }, { prompt: "a", count: 1.5 }, { prompt: "a", count: "2" }, { prompt: "a", size: "9x9" }, { prompt: "a", quality: "ultra" }, undefined]) {
      const { service, outputs, run } = setup();
      await run(callTool("generate_images", bad));
      expect(outputs()[0]).toContain("give a prompt of up to 4000 characters");
      expect(service.images).not.toHaveBeenCalled();
    }
  });

  it("is not offered without a service, or to Tandem Bot", async () => {
    const fake = fakeProvider([say("hi")]);
    const store = openStore(":memory:");
    const session = store.createSession(null);
    const options = { store, provider: fake.provider, storageRoot, sessionId: session.id, text: "hi", signal: new AbortController().signal, approve: async () => "once" as const, emit: () => {} };
    await runTurn(options);
    expect(fake.requests[0]!.tools.map((tool) => tool.name)).not.toContain("generate_images");
    const bot = fakeProvider([say("hi")]);
    const media: MediaService = { blocked: () => null, estimateImages: () => ({ usd: 0, model: "m" }), images: async () => set, estimateVoice: () => ({ usd: 0, model: "m" }), voice: async () => take, trim: async () => clip };
    await runTurn({ ...options, provider: bot.provider, media, bot: defaultBotRules });
    expect(bot.requests[0]!.tools.map((tool) => tool.name)).not.toEqual(expect.arrayContaining(["generate_images", "generate_voice", "trim_video"]));
    expect(bot.requests[0]!.tools.map((tool) => tool.name)).not.toContain("generate_voice");
  });
});

describe("the generate_voice tool", () => {
  it("asks first with the characters, the voice and the price, records, shows it and counts the cost", async () => {
    const { service, events, outputs, run } = setup();
    const fake = await run(callTool("generate_voice", { text: "  Hello there. Welcome.  ", voice: " Narrator " }));
    expect(fake.requests[0]!.tools.map((tool) => tool.name)).toContain("generate_voice");
    const asked = events.find((event) => event.type === "approval") as Extract<AgentEvent, { type: "approval" }>;
    expect(asked).toMatchObject({ tool: "generate_voice", path: "ElevenLabs" });
    expect(asked.preview).toBe("21 characters · Narrator · about $0.00 on voice-model\n\nHello there. Welcome.");
    expect(service.blocked).toHaveBeenCalledWith(expect.any(Number), "voice");
    expect(service.voice).toHaveBeenCalledWith({ text: "Hello there. Welcome.", voice: "Narrator" }, expect.any(AbortSignal));
    expect(events).toContainEqual({ type: "media", set: take });
    expect(events).toContainEqual({ type: "usage", inputTokens: 0, outputTokens: 0, cost: 0.002 });
    expect(outputs()[0]).toBe("Recorded hello-there.mp3 for $0.00 in the voice Narrator. The user hears it in the chat.");
  });

  it("uses the account's first voice when none is named, and says so on the card", async () => {
    const { events, outputs, run } = setup({ voice: vi.fn(async () => ({ ...take, voice: undefined as never })) });
    await run(callTool("generate_voice", { text: "Hi" }));
    expect((events.find((event) => event.type === "approval") as Extract<AgentEvent, { type: "approval" }>).preview).toContain("the first voice on your account");
    expect(outputs()[0]).toContain("in the voice of the account");
  });

  it("refuses empty or oversized words and a bad voice name, and makes nothing when denied or blocked", async () => {
    for (const bad of [{ text: "" }, { text: "x".repeat(5001) }, { text: "a", voice: 5 }, { text: "a", voice: "v".repeat(81) }, undefined]) {
      const { service, outputs, run } = setup();
      await run(callTool("generate_voice", bad));
      expect(outputs()[0]).toContain("give the words to speak");
      expect(service.voice).not.toHaveBeenCalled();
    }
    const denied = setup({}, "deny");
    await denied.run(callTool("generate_voice", { text: "Hi" }));
    expect(denied.service.voice).not.toHaveBeenCalled();
    expect(denied.outputs()[0]).toContain("the user did not want this made");
    const blocked = setup({ blocked: vi.fn(() => "There is no ElevenLabs key yet.") });
    await blocked.run(callTool("generate_voice", { text: "Hi" }));
    expect(blocked.events.some((event) => event.type === "approval")).toBe(false);
  });

  it("counts a billed recording even when it could not be kept", async () => {
    const { events, run } = setup({ voice: vi.fn(async () => { throw new MediaError("ElevenLabs did not send a recording this can play.", 0.01); }) });
    await run(callTool("generate_voice", { text: "Hi" }));
    expect(events).toContainEqual({ type: "usage", inputTokens: 0, outputTokens: 0, cost: 0.01 });
  });
});

describe("the trim_video tool", () => {
  const demo = path.join(storageRoot, "demo.mov");
  writeFileSync(demo, "x");

  it("resolves the file through the read policy, asks first at no cost, trims and shows the clip", async () => {
    const { service, events, outputs, run } = setup();
    const fake = await run(callTool("trim_video", { path: "demo.mov", start: 42.456, duration: 15, preset: "720p" }));
    expect(fake.requests[0]!.tools.map((tool) => tool.name)).toContain("trim_video");
    const asked = events.find((event) => event.type === "approval") as Extract<AgentEvent, { type: "approval" }>;
    expect(asked).toMatchObject({ tool: "trim_video", path: "macOS video converter" });
    expect(asked.preview).toBe(`15 s from 42.46 s · 720p · makes a new file, no cost\n\n${demo}`);
    expect(service.trim).toHaveBeenCalledWith({ source: demo, start: 42.46, duration: 15, preset: "720p" }, expect.any(AbortSignal));
    expect(events).toContainEqual({ type: "media", set: clip });
    expect(outputs()[0]).toBe("Trimmed demo-42s-15s.mp4 (0:42 in · 15 s clip · 0:57 out · 1080p). The user watches it in the chat.");
  });

  it("starts at the beginning and at 1080p when told nothing else", async () => {
    const { service, run } = setup();
    await run(callTool("trim_video", { path: "demo.mov", duration: 3 }));
    expect(service.trim).toHaveBeenCalledWith({ source: demo, start: 0, duration: 3, preset: "1080p" }, expect.any(AbortSignal));
  });

  it("uses the size the user chose in Settings when none is asked for", async () => {
    const { service, run } = setup({}, "once", undefined, { showPlan: true, threads: 3, media: { video: "720p" } });
    await run(callTool("trim_video", { path: "demo.mov", duration: 3 }));
    expect(service.trim).toHaveBeenCalledWith({ source: demo, start: 0, duration: 3, preset: "720p" }, expect.any(AbortSignal));
  });

  it("refuses bad numbers, and files the policy does not allow, before it asks", async () => {
    for (const bad of [undefined, { duration: 3 }, { path: "demo.mov" }, { path: "demo.mov", duration: 0 }, { path: "demo.mov", duration: 601 }, { path: "demo.mov", duration: 3, start: -1 }, { path: "demo.mov", duration: 3, start: "5" }, { path: "demo.mov", duration: 3, preset: "4k" }, { path: "", duration: 3 }]) {
      const { service, events, outputs, run } = setup();
      await run(callTool("trim_video", bad));
      expect(outputs()[0]).toContain("give the video's path");
      expect(service.trim).not.toHaveBeenCalled();
      expect(events.some((event) => event.type === "approval")).toBe(false);
    }
    for (const outside of ["../elsewhere.mov", "/etc/hosts.mov", ".env"]) {
      const { service, events, run } = setup();
      await run(callTool("trim_video", { path: outside, duration: 3 }));
      expect(service.trim).not.toHaveBeenCalled();
      expect(events.some((event) => event.type === "approval")).toBe(false);
    }
  });

  it("checks the file again after the card, and refuses when running programs is off", async () => {
    const resolve = vi.fn().mockReturnValueOnce(demo).mockImplementationOnce(() => { throw new Error("outside the project folders"); });
    const trim = vi.fn(async () => clip);
    const events: AgentEvent[] = [];
    const tool = videoTool({ media: { blocked: () => null, estimateImages: () => ({ usd: 0, model: "m" }), images: async () => set, estimateVoice: () => ({ usd: 0, model: "m" }), voice: async () => take, trim }, emit: (_, event) => events.push(event), approve: async () => "once", resolve });
    await expect(tool.run({ path: "demo.mov", duration: 3 }, new AbortController().signal)).rejects.toThrow("outside the project folders");
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(trim).not.toHaveBeenCalled();
    expect(events.some((event) => event.type === "approval")).toBe(true);
    const off = setup({}, "once", { ...defaultPermissions, commands: "never" });
    await off.run(callTool("trim_video", { path: "demo.mov", duration: 3 }));
    expect(off.outputs()[0]).toContain("running programs is turned off in Settings");
    expect(off.service.trim).not.toHaveBeenCalled();
  });

  it("makes nothing when denied or when trimming is not possible here", async () => {
    const denied = setup({}, "deny");
    await denied.run(callTool("trim_video", { path: "demo.mov", duration: 3 }));
    expect(denied.service.trim).not.toHaveBeenCalled();
    const blocked = setup({ blocked: vi.fn(() => "no converter") });
    await blocked.run(callTool("trim_video", { path: "demo.mov", duration: 3 }));
    expect(blocked.events.some((event) => event.type === "approval")).toBe(false);
    expect(blocked.outputs()[0]).toContain("no converter");
  });
});

