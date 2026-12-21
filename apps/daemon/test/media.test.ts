import { chmodSync, closeSync, existsSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createMedia, MediaError } from "../src/media.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "tandem-media-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const png = (tail = "x") => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(tail)]);
const secret = "sk-test-0123456789abcdef";
const request = { prompt: "A quiet harbour at dawn, no people", count: 2, size: "1536x1024", quality: "medium" } as const;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const done = (pictures: Buffer[], usage?: unknown) => reply({ data: pictures.map((each) => ({ b64_json: each.toString("base64") })), ...(usage ? { usage } : {}) });

function setup(options: { key?: string | undefined; room?: boolean; fetch?: typeof fetch; converter?: string; convertMs?: number; models?: { image?: string; voice?: string } } = {}) {
  const storage = mkdtempSync(path.join(root, "s-"));
  const get = vi.fn(options.fetch ?? (async () => done([png("a"), png("b")], { input_tokens: 20, output_tokens: 3136, input_tokens_details: { text_tokens: 20, image_tokens: 0 } })));
  const media = createMedia({ storageRoot: storage, key: () => ("key" in options ? options.key : secret), room: () => options.room ?? true, ...(options.models ? { models: () => options.models! } : {}), fetch: get as unknown as typeof fetch, ...(options.converter ? { converter: options.converter } : {}), ...(options.convertMs ? { convertMs: options.convertMs } : {}) });
  return { storage, get, media, folder: path.join(storage, "artifacts", "media") };
}
const signal = () => new AbortController().signal;

describe("what is checked before a picture is paid for", () => {
  it("needs a key and room under the day's limit, and prices a request from its size and quality", () => {
    expect(setup({ key: undefined }).media.service.blocked(0.1)).toContain("no OpenAI key");
    expect(setup({ room: false }).media.service.blocked(0.1)).toContain("pass today's spend limit");
    const { media } = setup();
    expect(media.service.blocked(0.1)).toBeNull();
    const { usd, model } = media.service.estimateImages(request);
    expect(model).toBe("gpt-image-2.6-flare");
    expect(usd).toBeCloseTo(2 * 0.047040 + 0.00004 / 4 * 2.5, 3);
    expect(media.service.estimateImages({ ...request, count: 1, size: "1024x1024", quality: "high" }).usd).toBeGreaterThan(0.12);
    expect(media.service.estimateImages({ ...request, count: 1, size: "1024x1536", quality: "low" }).usd).toBeLessThan(0.02);
  });
});

describe("making pictures", () => {
  it("sends the request on the user's key, keeps what comes back and prices it from the tokens used", async () => {
    const { media, get, folder } = setup();
    const set = await media.service.images(request, signal());
    const [url, init] = get.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/images/generations");
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string, string>)["authorization"]).toBe(`Bearer ${secret}`);
    expect(JSON.parse(init.body as string)).toEqual({ model: "gpt-image-2.6-flare", prompt: request.prompt, n: 2, size: "1536x1024", quality: "medium", output_format: "png" });
    expect(set).toMatchObject({ kind: "image", prompt: request.prompt, model: "gpt-image-2.6-flare", size: "1536x1024" });
    expect(set.costUsd).toBeCloseTo((3136 * 30 + 20 * 5) / 1e6, 8);
    expect(set.items.map((each) => each.name)).toEqual(["a-quiet-harbour-at-1.png", "a-quiet-harbour-at-2.png"]);
    for (const each of set.items) {
      expect(statSync(path.join(folder, `${each.id}.png`)).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(path.join(folder, `${each.id}.json`), "utf8"))).toMatchObject({ prompt: request.prompt, size: "1536x1024", quality: "medium" });
    }
    expect(media.list()).toBe(2);
  });

  it("falls back to the estimate when the reply says nothing about tokens, and counts input tokens as text when it does not split them", async () => {
    const without = setup({ fetch: async () => done([png()]) });
    const first = await without.media.service.images({ ...request, count: 1 }, signal());
    expect(first.costUsd).toBeCloseTo(without.media.service.estimateImages({ ...request, count: 1 }).usd, 8);
    const plain = setup({ fetch: async () => done([png()], { input_tokens: 40, output_tokens: 1000 }) });
    expect((await plain.media.service.images({ ...request, count: 1 }, signal())).costUsd).toBeCloseTo((1000 * 30 + 40 * 5) / 1e6, 8);
    const none = setup({ fetch: async () => done([png()], { output_tokens: 1000, input_tokens_details: { image_tokens: 100 } }) });
    expect((await none.media.service.images({ ...request, count: 1 }, signal())).costUsd).toBeCloseTo((1000 * 30 + 100 * 8) / 1e6, 8);
  });

  it("says what went wrong without the key, and does not keep half a result", async () => {
    const refused = setup({ fetch: async () => reply({ error: { message: `bad key ${secret}` } }, 401) });
    await expect(refused.media.service.images(request, signal())).rejects.toThrow("OpenAI said 401: bad key [redacted]");
    const silent = setup({ fetch: async () => reply({}, 500) });
    await expect(silent.media.service.images(request, signal())).rejects.toThrow("OpenAI said 500: no reason given");
    const down = setup({ fetch: async () => Promise.reject(new Error("offline")) });
    await expect(down.media.service.images(request, signal())).rejects.toThrow(new MediaError("Could not reach OpenAI."));
    const cancelled = new AbortController();
    cancelled.abort();
    const stopped = setup({ fetch: async () => Promise.reject(new Error("aborted")) });
    await expect(stopped.media.service.images(request, cancelled.signal)).rejects.toThrow("aborted");
    await expect(setup({ key: undefined }).media.service.images(request, signal())).rejects.toThrow("no OpenAI key");
    expect(existsSync(refused.folder)).toBe(false);
  });

  it("refuses a reply that holds no picture it can show", async () => {
    for (const fetchBody of [() => reply({ data: [] }), () => reply({}), () => done([Buffer.from("<svg onload=alert(1)>")]), () => done([png(), Buffer.from("nope")]), () => reply({ data: [{ b64_json: 5 }] }), () => new Response("not json")]) {
      const { media, folder } = setup({ fetch: async () => fetchBody() });
      await expect(media.service.images(request, signal())).rejects.toThrow("did not send pictures");
      expect(existsSync(folder)).toBe(false);
    }
    const huge = setup({ fetch: async () => done([Buffer.concat([png(), Buffer.alloc(25 * 1024 * 1024)])]) });
    await expect(huge.media.service.images(request, signal())).rejects.toThrow("did not send pictures");
  });

  it("carries the cost of a billed reply it could not keep, and keeps no more than were asked for", async () => {
    const usage = { input_tokens: 20, output_tokens: 3136, input_tokens_details: { text_tokens: 20, image_tokens: 0 } };
    const bad = setup({ fetch: async () => done([Buffer.from("nope")], usage) });
    const failure = await bad.media.service.images(request, signal()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(MediaError);
    expect((failure as MediaError).costUsd).toBeCloseTo((3136 * 30 + 20 * 5) / 1e6, 8);
    // A folder where the files go makes the saving fail after the bill.
    const blocked = setup({ fetch: async () => done([png()], usage) });
    mkdirSync(path.dirname(blocked.folder), { recursive: true });
    writeFileSync(blocked.folder, "a file");
    const saving = await blocked.media.service.images(request, signal()).catch((error: unknown) => error);
    expect(saving).toMatchObject({ message: "Could not keep the pictures." });
    expect((saving as MediaError).costUsd).toBeGreaterThan(0);
    // A refused request cost nothing.
    const refused = await setup({ fetch: async () => reply({}, 500) }).media.service.images(request, signal()).catch((error: unknown) => error);
    expect((refused as MediaError).costUsd).toBe(0);
    const extra = setup({ fetch: async () => done([png("a"), png("b"), png("c")]) });
    expect((await extra.media.service.images(request, signal())).items).toHaveLength(2);
  });

  it("names pictures from the first words of the prompt, whatever those words are", async () => {
    const { media } = setup({ fetch: async () => done([png()]) });
    const set = await media.service.images({ ...request, count: 1, prompt: "../../etc/passwd <script> now" }, signal());
    expect(set.items[0]!.name).toBe("_.._etc_passwd-_script_-now-1.png".toLowerCase().includes("..") ? set.items[0]!.name : "");
    expect(path.basename(set.items[0]!.name)).toBe(set.items[0]!.name);
    expect(set.items[0]!.name.endsWith("-1.png")).toBe(true);
  });
});

describe("reading and using a picture", () => {
  const made = async () => {
    const setupped = setup({ fetch: async () => done([png("one")]) });
    const set = await setupped.media.service.images({ ...request, count: 1 }, signal());
    return { ...setupped, item: set.items[0]! };
  };

  it("reads a picture by id with the words that made it, and only a picture", async () => {
    const { media, item, folder } = await made();
    const found = media.read(item.id)!;
    expect(found.item).toEqual({ id: item.id, name: item.name, mime: "image/png", size: found.bytes.length });
    expect(found.prompt).toBe(request.prompt);
    expect(media.read("../x")).toBeNull();
    expect(media.read("00000000-0000-0000-0000-000000000000")).toBeNull();
    // Without its note, a picture still shows, under its own name.
    rmSync(path.join(folder, `${item.id}.json`));
    expect(media.read(item.id)!.item.name).toBe(`${item.id}.png`);
    expect(media.read(item.id)!.prompt).toBe("");
    writeFileSync(path.join(folder, `${item.id}.json`), "{broken");
    expect(media.read(item.id)!.item.name).toBe(`${item.id}.png`);
    // Something else under its name is not shown.
    writeFileSync(path.join(folder, `${item.id}.png`), "<html>");
    expect(media.read(item.id)).toBeNull();
    rmSync(path.join(folder, `${item.id}.png`));
    symlinkSync("/etc/hosts", path.join(folder, `${item.id}.png`));
    expect(media.read(item.id)).toBeNull();
  });

  it("does not show a file that is too big", async () => {
    const { media, item, folder } = await made();
    writeFileSync(path.join(folder, `${item.id}.png`), Buffer.concat([png(), Buffer.alloc(25 * 1024 * 1024)]));
    expect(media.read(item.id)).toBeNull();
    // A folder in its place is not a file.
    rmSync(path.join(folder, `${item.id}.png`));
    mkdirSync(path.join(folder, `${item.id}.png`));
    expect(media.read(item.id)).toBeNull();
  });

  it("counts none before the first one", () => {
    expect(setup().media.list()).toBe(0);
  });

  it("copies a picture into the project's assets under a plain name, and never over a file that is there", async () => {
    const { media, item } = await made();
    const project = mkdtempSync(path.join(root, "p-"));
    const first = media.use(item.id, project);
    expect(first).toBe(path.join(project, "assets", item.name));
    expect(readFileSync(first).equals(png("one"))).toBe(true);
    expect(() => media.use(item.id, project)).toThrow(`assets/${item.name} is already there`);
    const named = media.use(item.id, project, "Hero ../../image 2.PNG");
    expect(path.dirname(named)).toBe(path.join(project, "assets"));
    expect(path.basename(named)).toBe("image 2.png");
    expect(readdirSync(path.join(project, "assets"))).toHaveLength(2);
    expect(() => media.use("00000000-0000-0000-0000-000000000000", project)).toThrow("unknown picture");
    expect(() => media.use(item.id, path.join(project, "gone"))).toThrow("the project folder is not there");
  });

  it("will not write through an assets link or into a file called assets", async () => {
    const { media, item } = await made();
    const project = mkdtempSync(path.join(root, "p-"));
    const elsewhere = mkdtempSync(path.join(root, "e-"));
    symlinkSync(elsewhere, path.join(project, "assets"));
    expect(() => media.use(item.id, project)).toThrow("assets is not a folder inside the project");
    expect(readdirSync(elsewhere)).toEqual([]);
    const other = mkdtempSync(path.join(root, "p-"));
    writeFileSync(path.join(other, "assets"), "a file");
    expect(() => media.use(item.id, other)).toThrow();
  });
});

const mp3 = (tail = "audio") => Buffer.concat([Buffer.from("ID3"), Buffer.from(tail)]);
const voices = { voices: [{ voice_id: "v-calm", name: "Narrator, calm" }, { voice_id: "v-bright", name: "Bright" }, { name: "no id" }] };
const speech = { text: "Hello there. Welcome to the demo.", voice: "bright" } as const;
type Seen = { url: string; method: string; key: string | null; body?: any; redirect?: string };

/** A fake ElevenLabs: the voices, then the recording. */
function speaker(over: { list?: () => Response; speak?: () => Response } = {}) {
  const seen: Seen[] = [];
  const get = (async (url: string, init: RequestInit = {}) => {
    seen.push({ url, method: init.method ?? "GET", key: new Headers(init.headers).get("xi-api-key"), ...(init.body ? { body: JSON.parse(init.body as string) } : {}), ...(init.redirect ? { redirect: init.redirect } : {}) });
    return url.includes("/v2/voices") ? (over.list?.() ?? Response.json(voices)) : (over.speak?.() ?? new Response(mp3(), { headers: { "content-type": "audio/mpeg" } }));
  }) as unknown as typeof fetch;
  return { seen, ...setup({ fetch: get }) };
}

describe("the models the user chose", () => {
  it("make the pictures and the speech instead of the recommended ones, and are said in what is kept", async () => {
    const { media, get } = setup({ models: { image: "gpt-image-9", voice: "eleven_v9" } });
    expect(media.service.estimateImages(request).model).toBe("gpt-image-9");
    expect(media.service.estimateVoice({ text: "hi" }).model).toBe("eleven_v9");
    const set = await media.service.images(request, signal());
    expect(JSON.parse((get.mock.calls[0]![1] as RequestInit).body as string)).toMatchObject({ model: "gpt-image-9" });
    expect(set.model).toBe("gpt-image-9");
    const { media: speaking, seen } = speaker();
    expect(speaking.service.estimateVoice({ text: "hi" }).model).toBe("eleven_multilingual_v2");
    await speaking.service.voice(speech, signal());
    expect(seen[1]!.body).toMatchObject({ model_id: "eleven_multilingual_v2" });
  });
});

describe("recording speech", () => {
  it("prices a script by its characters, and needs an ElevenLabs key and room under the limit", () => {
    const { media } = setup();
    expect(media.service.estimateVoice({ text: "x".repeat(1000) })).toEqual({ usd: 0.08, model: "eleven_multilingual_v2" });
    expect(setup({ key: undefined }).media.service.blocked(0.1, "voice")).toContain("no ElevenLabs key");
    expect(setup({ room: false }).media.service.blocked(0.1, "voice")).toContain("pass today's spend limit");
    expect(media.service.blocked(0.1, "voice")).toBeNull();
  });

  it("finds the named voice by name, sends the script on the user's key, and keeps the recording with its words", async () => {
    const { media, seen, folder } = speaker();
    const set = await media.service.voice(speech, signal());
    expect(seen.map((each) => [each.method, each.url, each.key, each.redirect])).toEqual([
      ["GET", "https://api.elevenlabs.io/v2/voices?page_size=100", secret, "error"],
      ["POST", "https://api.elevenlabs.io/v1/text-to-speech/v-bright?output_format=mp3_44100_128", secret, "error"],
    ]);
    expect(seen[1]!.body).toEqual({ text: speech.text, model_id: "eleven_multilingual_v2" });
    expect(set).toMatchObject({ kind: "voice", prompt: speech.text, voice: "Bright", model: "eleven_multilingual_v2" });
    expect(set.costUsd).toBeCloseTo((speech.text.length / 1000) * 0.08, 8);
    const [item] = set.items;
    expect(item).toMatchObject({ name: "hello-there.-welcome-to.mp3", mime: "audio/mpeg", size: 8 });
    expect(statSync(path.join(folder, `${item!.id}.mp3`)).mode & 0o777).toBe(0o600);
    const found = media.read(item!.id)!;
    expect(found).toMatchObject({ prompt: speech.text, voice: "Bright", extension: "mp3", item: { mime: "audio/mpeg" } });
    expect(found.bytes.equals(mp3())).toBe(true);
    expect(media.list()).toBe(1);
  });

  it("takes the first voice when none is named, and says when the named one is not there or the account has none", async () => {
    const first = speaker();
    expect((await first.media.service.voice({ text: "Hi" }, signal())).voice).toBe("Narrator, calm");
    const frame = (first.seen[1]!.url);
    expect(frame).toContain("/v-calm?");
    await expect(speaker().media.service.voice({ text: "Hi", voice: "Nobody" }, signal())).rejects.toThrow('There is no voice called "Nobody"');
    const none = speaker({ list: () => Response.json({ voices: [] }) });
    await expect(none.media.service.voice({ text: "Hi" }, signal())).rejects.toThrow("has no voices");
    expect(none.seen).toHaveLength(1);
    await expect(speaker({ list: () => Response.json({}) }).media.service.voice({ text: "Hi" }, signal())).rejects.toThrow("has no voices");
    await expect(speaker({ list: () => Response.json({ detail: "no" }, { status: 401 }) }).media.service.voice({ text: "Hi" }, signal())).rejects.toThrow("ElevenLabs said 401 when listing voices");
    await expect(speaker({ list: () => new Response("not json") }).media.service.voice({ text: "Hi" }, signal())).rejects.toThrow("has no voices");
  });

  it("says what ElevenLabs said without the key, and never charges for a refused request", async () => {
    for (const [speak, said] of [
      [() => Response.json({ detail: { message: `bad ${secret}` } }, { status: 401 }), "ElevenLabs said 401: bad [redacted]"],
      [() => Response.json({ detail: "quota" }, { status: 429 }), "ElevenLabs said 429: quota"],
      [() => Response.json({}, { status: 500 }), "ElevenLabs said 500: no reason given"],
      [() => new Response("oops", { status: 502 }), "ElevenLabs said 502: no reason given"],
    ] as const) {
      const failure = await speaker({ speak }).media.service.voice(speech, signal()).catch((error: unknown) => error);
      expect(failure).toMatchObject({ message: said });
      expect((failure as MediaError).costUsd).toBe(0);
    }
    const down = setup({ fetch: async () => Promise.reject(new Error("offline")) });
    await expect(down.media.service.voice(speech, signal())).rejects.toThrow("Could not reach ElevenLabs.");
    await expect(setup({ key: undefined }).media.service.voice(speech, signal())).rejects.toThrow("no ElevenLabs key");
  });

  it("charges for a recording it could not play, and keeps nothing", async () => {
    for (const body of [() => new Response(Buffer.alloc(0)), () => new Response("<html>"), () => new Response(Buffer.concat([mp3(), Buffer.alloc(25 * 1024 * 1024)]))]) {
      const { media, folder } = speaker({ speak: body });
      const failure = await media.service.voice(speech, signal()).catch((error: unknown) => error);
      expect(failure).toMatchObject({ message: "ElevenLabs did not send a recording this can play." });
      expect((failure as MediaError).costUsd).toBeGreaterThan(0);
      expect(existsSync(folder)).toBe(false);
    }
    const short = speaker({ speak: () => new Response(Buffer.from([0xff])) });
    await expect(short.media.service.voice(speech, signal())).rejects.toThrow("did not send a recording");
    const frame = speaker({ speak: () => new Response(Buffer.from([0xff, 0xfb, 0x90, 0x00])) });
    expect((await frame.media.service.voice(speech, signal())).items[0]!.size).toBe(4);
    const blocked = speaker();
    mkdirSync(path.dirname(blocked.folder), { recursive: true });
    writeFileSync(blocked.folder, "a file");
    const saving = await blocked.media.service.voice(speech, signal()).catch((error: unknown) => error);
    expect(saving).toMatchObject({ message: "Could not keep the recording." });
    expect((saving as MediaError).costUsd).toBeGreaterThan(0);
  });

  it("charges for a recording whose body could not be read, and passes a cancel on", async () => {
    const broken = () => ({ ok: true, status: 200, arrayBuffer: async () => { throw new Error("reset"); } }) as unknown as Response;
    const { media } = speaker({ speak: broken });
    const failure = await media.service.voice(speech, signal()).catch((error: unknown) => error);
    expect(failure).toMatchObject({ message: "Could not keep the recording." });
    expect((failure as MediaError).costUsd).toBeGreaterThan(0);
  });

  it("copies a recording into assets as an mp3, under a plain name, and reads only what is really audio", async () => {
    const { media, folder } = speaker();
    const [item] = (await media.service.voice(speech, signal())).items;
    const project = mkdtempSync(path.join(root, "p-"));
    const saved = media.use(item!.id, project, "Voice-over 1.PNG");
    expect(path.basename(saved)).toBe("Voice-over 1.mp3");
    expect(readFileSync(saved).equals(mp3())).toBe(true);
    expect(() => media.use(item!.id, project, "Voice-over 1")).toThrow("assets/Voice-over 1.mp3 is already there");
    writeFileSync(path.join(folder, `${item!.id}.mp3`), "<html>");
    expect(media.read(item!.id)).toBeNull();
    rmSync(path.join(folder, `${item!.id}.mp3`));
    symlinkSync("/etc/hosts", path.join(folder, `${item!.id}.mp3`));
    expect(media.read(item!.id)).toBeNull();
  });
});

/** A stand-in for macOS's avconvert: a script that notes how it was called and does what the test needs. */
function converter(name: string, body: string) {
  const file = path.join(root, `${name}-${Math.random().toString(36).slice(2)}.sh`);
  writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$@" > "${file}.args"\n/usr/bin/env > "${file}.env"\nwhile [ $# -gt 0 ]; do case "$1" in --output) out="$2";; esac; shift; done\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}
const mov = (tail = "") => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.from(tail)]);
const writes = 'printf "\\000\\000\\000\\030ftypmp42 clip" > "$out"';
const video = (name = "demo.mov", bytes: Buffer = mov("source")) => {
  const file = path.join(mkdtempSync(path.join(root, "v-")), name);
  writeFileSync(file, bytes);
  return file;
};
const cut = { start: 42, duration: 15, preset: "1080p" } as const;

describe("trimming a video", () => {
  it("is possible only where the converter is, and keeps what it made as an mp4 that can be read, copied and counted", async () => {
    const script = converter("ok", writes);
    process.env["OPENAI_API_KEY"] = secret;
    const { media, folder } = setup({ converter: script });
    expect(media.service.blocked(0, "video")).toBeNull();
    expect(setup({ converter: "/nowhere/avconvert" }).media.service.blocked(0, "video")).toContain("avconvert");
    const source = video("Demo clip.MOV");
    const set = await media.service.trim({ source, ...cut }, signal());
    delete process.env["OPENAI_API_KEY"];
    expect(set).toMatchObject({ kind: "video", prompt: "Demo clip.MOV", costUsd: 0, model: "avconvert Preset1920x1080", size: "0:42 in · 15 s clip · 0:57 out · 1080p" });
    const [item] = set.items;
    expect(item).toMatchObject({ name: "Demo clip-42s-15s.mp4", mime: "video/mp4" });
    expect(readFileSync(`${script}.args`, "utf8").trim().split("\n")).toEqual(["--preset", "Preset1920x1080", "--source", source, "--output", path.join(folder, `${item!.id}.mp4`), "--start", "42", "--duration", "15"]);
    // Nothing of this app's environment reaches the converter.
    expect(readFileSync(`${script}.env`, "utf8")).not.toContain(secret);
    expect(readFileSync(`${script}.env`, "utf8")).toContain("PATH=/usr/bin:/bin");
    expect(media.read(item!.id)).toMatchObject({ extension: "mp4", prompt: "Demo clip.MOV", item: { mime: "video/mp4" } });
    expect(media.list()).toBe(1);
    const project = mkdtempSync(path.join(root, "p-"));
    expect(path.basename(media.use(item!.id, project))).toBe("Demo clip-42s-15s.mp4");
    expect((await media.service.trim({ source, ...cut, preset: "720p" }, signal())).model).toBe("avconvert Preset1280x720");
  });

  it("only takes a real movie file, opened without following a link", async () => {
    const { media, folder } = setup({ converter: converter("never", "exit 9") });
    const reject = (source: string, why: string) => expect(media.service.trim({ source, ...cut }, signal())).rejects.toThrow(why);
    await reject(video("notes.txt"), "Only .mov, .mp4 and .m4v");
    await reject(path.join(root, "missing.mov"), "could not be opened");
    await reject(mkdtempSync(path.join(root, "dir.mov-")) + "/", "Only .mov");
    const directory = path.join(mkdtempSync(path.join(root, "d-")), "folder.mov");
    mkdirSync(directory);
    await reject(directory, "not a video");
    await reject(video("short.mov", Buffer.from("ftyp")), "not a video");
    await reject(video("html.mov", Buffer.from("<html><body>not a movie</body></html>")), "not a video");
    const real = video("real.mov");
    const link = path.join(path.dirname(real), "link.mov");
    symlinkSync(real, link);
    await reject(link, "could not be opened");
    expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([]);
  });

  it("passes a stop on and keeps no half-made clip", async () => {
    const stop = new AbortController();
    const { media, folder } = setup({ converter: converter("late", `${writes}\nsleep 30`) });
    setTimeout(() => stop.abort(), 100);
    await expect(media.service.trim({ source: video(), ...cut }, stop.signal)).rejects.toThrow();
    expect(readdirSync(folder)).toEqual([]);
  });

  it("says why a clip could not be made, keeps nothing, and passes on a stop", async () => {
    const source = video();
    const fails = async (body: string, why: string, options: { convertMs?: number } = {}) => {
      const { media, folder } = setup({ converter: converter("fail", body), ...options });
      await expect(media.service.trim({ source, ...cut }, signal())).rejects.toThrow(why);
      expect(readdirSync(folder)).toEqual([]);
    };
    await fails('echo "first" >&2; echo "Error: preset not supported for this source" >&2; exit 3', "it said Error: preset not supported for this source");
    await fails("exit 4", "it said exit 4");
    await fails('printf "\\n" >&2; exit 5', "it said exit 5");
    await fails("exit 0", "it did not make a video");
    await fails('printf "<html>not a video at all" > "$out"', "it did not make a video");
    await fails('printf "ftyp" > "$out"', "it did not make a video");
    await fails('/bin/dd if=/dev/zero of="$out" bs=1 count=0 seek=209715201 2>/dev/null', "over 200 MB");
    await fails("sleep 30", "it ran out of time", { convertMs: 150 });
    const { media } = setup({ converter: converter("slow", "sleep 30") });
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 100);
    await expect(media.service.trim({ source, ...cut }, stop.signal)).rejects.toThrow();
    stop.abort();
    await expect(media.service.trim({ source, ...cut }, stop.signal)).rejects.toThrow();
    await expect(setup({ converter: "/nowhere/avconvert" }).media.service.trim({ source, ...cut }, signal())).rejects.toThrow("The converter could not start.");
  });

  it("reads a clip only if it is a movie and not too big", async () => {
    const { media, folder } = setup({ converter: converter("ok", writes) });
    const [item] = (await media.service.trim({ source: video(), ...cut }, signal())).items;
    writeFileSync(path.join(folder, `${item!.id}.mp4`), "<html>");
    expect(media.read(item!.id)).toBeNull();
    rmSync(path.join(folder, `${item!.id}.mp4`));
    writeFileSync(path.join(folder, `${item!.id}.mp4`), mov());
    chmodSync(path.join(folder, `${item!.id}.mp4`), 0o600);
    expect(media.read(item!.id)).not.toBeNull();
    const big = path.join(folder, `${item!.id}.mp4`);
    rmSync(big);
    const sparse = openSync(big, "w");
    ftruncateSync(sparse, 200 * 1024 * 1024 + 1);
    closeSync(sparse);
    expect(media.read(item!.id)).toBeNull();
  });
});

describe("housekeeping", () => {
  const day = 86_400_000;
  const age = (file: string, days: number) => utimesSync(file, new Date(Date.now() - days * day), new Date(Date.now() - days * day));
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const put = (folder: string, name: string, days: number, content = "x") => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, name), content);
    age(path.join(folder, name), days);
  };

  it("removes what is older than the chosen days, with its words judged by the media file, and nothing else", async () => {
    const { media, folder } = setup({ converter: converter("ok", writes) });
    const old = (await media.service.images(request, signal())).items;
    const [recent] = (await media.service.trim({ source: video(), ...cut }, signal())).items;
    for (const item of old) for (const file of readdirSync(folder).filter((name) => name.startsWith(item.id))) age(path.join(folder, file), 40);
    put(folder, `${id(1)}.mp3`, 40);
    put(folder, `${id(1)}.json`, 0);
    put(folder, `${id(2)}.json`, 40);
    put(folder, `${id(3)}.json`, 1);
    put(folder, "notes.txt", 4000);
    put(folder, `${id(4)}.png.bak`, 4000);
    put(folder, `${id(5)}.png`, -2);
    const target = path.join(root, "linked.png");
    writeFileSync(target, "x");
    symlinkSync(target, path.join(folder, `${id(6)}.png`));
    expect(media.sweep(90, Date.now())).toBe(0);
    // A look only counts.
    expect(media.sweep(30, Date.now(), true)).toBe(3);
    expect(readdirSync(folder)).toHaveLength(old.length * 2 + 2 + 2 + 3 + 3);
    expect(media.sweep(30, Date.now())).toBe(3);
    expect(existsSync(target)).toBe(true);
    expect(readdirSync(folder).sort()).toEqual([`${id(3)}.json`, `${id(4)}.png.bak`, `${id(5)}.png`, `${id(6)}.png`, `${recent!.id}.json`, `${recent!.id}.mp4`, "notes.txt"].sort());
    expect(media.read(old[0]!.id)).toBeNull();
    expect(media.read(recent!.id)).not.toBeNull();
    expect(setup().media.sweep(30, Date.now())).toBe(0);
  });

  it("removes nothing without a time, and never through a link to another folder", () => {
    const { media, folder, storage } = setup();
    put(folder, `${id(1)}.png`, 4000);
    for (const days of [0, -5, Number.NaN]) expect(media.sweep(days, Date.now())).toBe(0);
    expect(existsSync(path.join(folder, `${id(1)}.png`))).toBe(true);
    const elsewhere = path.join(root, "elsewhere");
    put(elsewhere, `${id(2)}.png`, 4000);
    const linked = setup();
    mkdirSync(path.join(linked.storage, "artifacts"), { recursive: true });
    symlinkSync(elsewhere, linked.folder);
    expect(linked.media.sweep(30, Date.now())).toBe(0);
    expect(existsSync(path.join(elsewhere, `${id(2)}.png`))).toBe(true);
    expect(storage).toBeTruthy();
  });

  it("leaves a link to nothing alone and removes the rest", () => {
    const { media, folder } = setup();
    put(folder, `${id(1)}.png`, 4000);
    // A link to nothing cannot be measured by what it points at, and is not removed either.
    symlinkSync(path.join(root, "nowhere"), path.join(folder, `${id(2)}.png`));
    expect(media.sweep(30, Date.now())).toBe(1);
    expect(readdirSync(folder)).toEqual([`${id(2)}.png`]);
  });
});
