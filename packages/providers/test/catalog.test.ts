import { describe, expect, it } from "vitest";
import { apiHosts, envKey, isModelSpec, listModels, listSpeechModels, listVoices, maskKey, removeKey, runFile, setKey, toModelMessages, voiceProviders } from "../src/index.ts";
import { fakeKeychain } from "./fake-keychain.ts";

const key = "sk-test-0123456789abcdef";

describe("keys", () => {
  it("saves on stdin, never as an argument, and checks it was kept", () => {
    const keychain = fakeKeychain();
    setKey("openai", key, keychain.run);
    expect(keychain.items).toEqual({ openai: key });
    expect(keychain.calls.flatMap((call) => call.args).join(" ")).not.toContain(key);
    removeKey("openai", keychain.run);
    expect(keychain.items).toEqual({});
  });
  it("refuses what would read as more commands, and a Keychain that did not save", () => {
    const keychain = fakeKeychain();
    for (const bad of ["short", `${key}"`, `${key}'`, `${key}\\`, `${key} -T x`, `${key}\ndelete-keychain`]) {
      expect(() => setKey("openai", bad, keychain.run)).toThrow("API key");
    }
    expect(keychain.calls).toEqual([]);
    expect(() => setKey("openai", key, () => "something else")).toThrow("did not save");
  });
  it("passes input to a program", () => {
    expect(runFile("/bin/cat", [], "over stdin")).toBe("over stdin");
  });
  it("shows only the ends of a long key", () => {
    expect(maskKey(key)).toBe("sk-test…cdef");
    expect(maskKey("shortkey")).toBe("…");
  });
});

describe("isModelSpec", () => {
  it("takes a known provider and a plain id", () => {
    for (const good of ["anthropic:claude-sonnet-5-5", "openai-compatible:hf.co/a/b:Q4"]) expect(isModelSpec(good)).toBe(true);
    for (const bad of ["claude", "nope:x", "openai:", "openai:a b", "google:../../x", 3, undefined]) expect(isModelSpec(bad)).toBe(false);
  });
});

describe("listModels", () => {
  const answering = (status: number, body: unknown) => {
    const asked: { url: string; headers: Record<string, string>; redirect: unknown }[] = [];
    const fake = (async (url: unknown, init: RequestInit) => {
      asked.push({ url: String(url), headers: init.headers as Record<string, string>, redirect: init.redirect });
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    }) as typeof fetch;
    return { fake, asked };
  };

  it("asks each provider at its own host, with its own header, without following redirects", async () => {
    const { fake, asked } = answering(200, { data: [] });
    for (const provider of ["anthropic", "openai", "google"] as const) await listModels(provider, { key, fetch: fake });
    await listModels("openai-compatible", { baseURL: "http://127.0.0.1:1/v1", fetch: fake });
    await listModels("openai-compatible", { baseURL: "http://127.0.0.1:1/v1", key, fetch: fake });
    expect(asked.map((each) => each.url)).toEqual([
      `${apiHosts.anthropic}/models?limit=100`,
      `${apiHosts.openai}/models`,
      `${apiHosts.google}/models?pageSize=200`,
      "http://127.0.0.1:1/v1/models",
      "http://127.0.0.1:1/v1/models",
    ]);
    expect(asked[0]!.headers["x-api-key"]).toBe(key);
    expect(asked[1]!.headers["authorization"]).toBe(`Bearer ${key}`);
    expect(asked[2]!.headers["x-goog-api-key"]).toBe(key);
    expect(asked[3]!.headers).toEqual({});
    expect(asked.every((each) => each.redirect === "error")).toBe(true);
    // Nothing to send a key with is still a question the provider answers.
    for (const provider of ["anthropic", "google"] as const) await listModels(provider, { fetch: fake });
    expect(asked.at(-1)!.headers["x-goog-api-key"]).toBe("");
    expect(asked.at(-2)!.headers["x-api-key"]).toBe("");
  });
  it("lists the models that can talk", async () => {
    const claude = answering(200, { data: [{ id: "claude-opus-5-5", display_name: "Claude Opus 5.5" }, {}] });
    expect(await listModels("anthropic", { key, fetch: claude.fake })).toEqual({ status: "ok", models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5" }] });
    const gpt = answering(200, { data: [{ id: "gpt-5" }, { id: "gpt-5-audio" }, { id: "text-embedding-3" }] });
    expect((await listModels("openai", { key, fetch: gpt.fake })).models).toEqual([{ id: "gpt-5", name: "gpt-5" }]);
    const gemini = answering(200, { models: [{ name: "models/gemini-pro", displayName: "Gemini Pro" }, { name: "models/gemini-embedding" }] });
    expect((await listModels("google", { key, fetch: gemini.fake })).models).toEqual([{ id: "gemini-pro", name: "Gemini Pro" }]);
    expect((await listModels("openai", { key, fetch: answering(200, {}).fake })).models).toEqual([]);
  });
  it("says why a key does not work, without repeating it", async () => {
    const said = (status: number, message: string) => listModels("openai", { key, fetch: answering(status, { error: { message } }).fake });
    expect(await said(401, `bad key ${key}`)).toEqual({ status: "rejected", message: "401 bad key [redacted]", models: [] });
    expect((await said(403, "no")).status).toBe("rejected");
    expect((await said(400, "API key not valid")).status).toBe("rejected");
    expect((await said(400, "bad request")).status).toBe("unreachable");
    expect((await said(402, "pay")).status).toBe("no-credit");
    expect(await listModels("anthropic", { fetch: answering(500, "oops").fake })).toEqual({ status: "unreachable", message: "500", models: [] });
    const down = (async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;
    expect((await listModels("openai-compatible", { baseURL: "http://127.0.0.1:1/v1", fetch: down })).message).toBe("could not reach it");
  });
});

describe("listSpeechModels", () => {
  const key = "xi-secret-0123456789";
  it("lists only what ElevenLabs says can speak, with the key in its one header, and nothing when it cannot be asked", async () => {
    const asked: { url: string; headers: unknown }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      asked.push({ url, headers: init.headers });
      return Response.json([{ model_id: "eleven_a", name: "A", can_do_text_to_speech: true }, { model_id: "eleven_b", name: "B", can_do_text_to_speech: false }, { name: "No id", can_do_text_to_speech: true }]);
    }) as unknown as typeof fetch;
    expect(await listSpeechModels({ key, fetch: fake })).toEqual([{ id: "eleven_a", name: "A" }]);
    expect(asked).toEqual([{ url: `${apiHosts.elevenlabs}/v1/models`, headers: { "xi-api-key": key } }]);
    expect(await listSpeechModels({ key, fetch: (async () => Response.json({ not: "a list" })) as unknown as typeof fetch })).toEqual([]);
    expect(await listSpeechModels({ key, fetch: (async () => new Response("<html>")) as unknown as typeof fetch })).toEqual([]);
    expect(await listSpeechModels({ key, fetch: (async () => new Response("no", { status: 401 })) as unknown as typeof fetch })).toEqual([]);
    expect(await listSpeechModels({ key, fetch: (async () => { throw new Error("offline"); }) as unknown as typeof fetch })).toEqual([]);
  });
});

describe("listVoices", () => {
  const key = "xi-secret-0123456789";
  it("lists the voices of an account with the key in the one header ElevenLabs reads, and never follows a redirect", async () => {
    const asked: { url: string; headers: unknown; redirect: unknown }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      asked.push({ url, headers: init.headers, redirect: init.redirect });
      return Response.json({ voices: [{ voice_id: "a", name: "Calm" }, { voice_id: "b" }, { name: "No id" }] });
    }) as unknown as typeof fetch;
    expect(await listVoices({ key, fetch: fake })).toEqual({ status: "ok", models: [{ id: "a", name: "Calm" }] });
    expect(asked).toEqual([{ url: `${apiHosts.elevenlabs}/v2/voices?page_size=100`, headers: { "xi-api-key": key }, redirect: "error" }]);
    expect(await listVoices({ key, fetch: (async () => Response.json({})) as unknown as typeof fetch })).toEqual({ status: "ok", models: [] });
  });
  it("tells a refused key from a refused request, without the key", async () => {
    const reply = (status: number, body: unknown) => (async () => Response.json(body, { status })) as unknown as typeof fetch;
    expect(await listVoices({ key, fetch: reply(401, { detail: { message: `bad ${key}` } }) })).toEqual({ status: "rejected", message: "401 bad [redacted]", models: [] });
    expect(await listVoices({ key, fetch: reply(403, { detail: "no" }) })).toEqual({ status: "rejected", message: "403 no", models: [] });
    expect(await listVoices({ key, fetch: reply(500, {}) })).toEqual({ status: "unreachable", message: "500", models: [] });
    expect(await listVoices({ key, fetch: (async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch })).toMatchObject({ status: "unreachable" });
    expect(await listVoices({ key, fetch: (async () => Promise.reject(new Error("offline"))) as unknown as typeof fetch })).toEqual({ status: "unreachable", message: "could not reach it", models: [] });
  });
  it("is a voice provider with its own key variable, not a chat one", () => {
    expect(voiceProviders).toEqual(["elevenlabs"]);
    expect(envKey("elevenlabs")).toBe("ELEVENLABS_API_KEY");
    expect(isModelSpec("elevenlabs:voice")).toBe(false);
  });
});

describe("history from another provider", () => {
  it("keeps call ids that every provider takes", () => {
    const messages = toModelMessages([
      { role: "assistant", text: "", toolCalls: [{ id: "call.1:a", name: "read_file", input: {} }] },
      { role: "tool", callId: "call.1:a", name: "read_file", output: "ok", isError: false },
    ]);
    const ids = messages.flatMap((message) => (message.content as { toolCallId: string }[]).map((part) => part.toolCallId));
    expect(ids).toEqual(["call_1_a", "call_1_a"]);
  });
});
