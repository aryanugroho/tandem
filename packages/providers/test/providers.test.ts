import { once } from "node:events";
import { createServer } from "node:http";
import type { Message, ModelEvent, ModelRequest } from "@tandem/core";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { aiSdkProvider, anthropicPrices, apiHosts, apiKey, providerNames, resolveModel, runFile, toModelMessages } from "../src/index.ts";

const usage = {
  inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
};
const history: Message[] = [
  { role: "user", text: "hi" },
  { role: "assistant", text: "looking", toolCalls: [{ id: "1", name: "read_file", input: { path: "a" } }] },
  { role: "tool", callId: "1", name: "read_file", output: "no", isError: true },
  { role: "assistant", text: "", toolCalls: [{ id: "2", name: "read_file", input: { path: "b" } }] },
  { role: "tool", callId: "2", name: "read_file", output: "yes", isError: false },
];
const request: ModelRequest = {
  system: "be brief",
  messages: history,
  tools: [{ name: "read_file", description: "read", parameters: { type: "object", properties: {} } }],
  signal: new AbortController().signal,
};

async function events(parts: unknown[]) {
  const model = new MockLanguageModelV4({
    doStream: async () => ({ stream: convertArrayToReadableStream(parts as never[]) }),
  });
  const all: ModelEvent[] = [];
  for await (const event of aiSdkProvider(model).stream(request)) all.push(event);
  return { all, model };
}

describe("aiSdkProvider", () => {
  it("streams text, tool calls and usage, sending the history and tools", async () => {
    const { all, model } = await events([
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: "ok" },
      { type: "text-end", id: "t" },
      { type: "tool-call", toolCallId: "9", toolName: "read_file", input: '{"path":"c"}' },
      { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
    ]);
    expect(all).toEqual([
      { type: "text", text: "ok" },
      { type: "tool-call", call: { id: "9", name: "read_file", input: { path: "c" } } },
      { type: "usage", inputTokens: 5, outputTokens: 2 },
    ]);
    const sent = JSON.stringify(model.doStreamCalls[0]);
    for (const text of ["be brief", "looking", "error-text", "yes", "read_file"]) expect(sent).toContain(text);
  });

  it("reports zero usage when the provider gives none, and throws provider errors", async () => {
    const none = { inputTokens: {}, outputTokens: {} };
    const { all } = await events([{ type: "finish", finishReason: { unified: "stop" }, usage: none }]);
    expect(all).toEqual([{ type: "usage", inputTokens: 0, outputTokens: 0 }]);
    await expect(events([{ type: "error", error: new Error("overloaded") }])).rejects.toThrow("overloaded");
    await expect(events([{ type: "error", error: "plain failure" }])).rejects.toThrow("plain failure");
  });

  it("prices usage where the model price is known, per million tokens", async () => {
    const model = new MockLanguageModelV4({
      doStream: async () => ({ stream: convertArrayToReadableStream([{ type: "finish", finishReason: { unified: "stop", raw: undefined }, usage }] as never[]) }),
    });
    const all: ModelEvent[] = [];
    for await (const event of aiSdkProvider(model, [], anthropicPrices["claude-sonnet-5-5"]).stream(request)) all.push(event);
    expect(all).toEqual([{ type: "usage", inputTokens: 5, outputTokens: 2, cost: (5 * 2 + 2 * 10) / 1_000_000 }]);
    expect([anthropicPrices["claude-haiku-5-5"]!(100_000), anthropicPrices["claude-haiku-5-5"]!(100_001)]).toEqual([[0.1, 0.5], [0.5, 2.5]]);
    expect([anthropicPrices["claude-opus-5-5"]!(1), anthropicPrices["claude-fable-5-2"]!(1)]).toEqual([[4, 20], [8, 40]]);
  });

  it("leaves out an empty assistant text", () => {
    expect(toModelMessages(history)[3]).toMatchObject({ content: [{ type: "tool-call" }] });
  });
});

describe("apiKey", () => {
  it("prefers the environment, then the Keychain", () => {
    expect(apiKey("openai-compatible", { OPENAI_COMPATIBLE_API_KEY: "env" }, () => "chain")).toBe("env");
    expect(apiKey("anthropic", {}, (_file, args) => `${args.at(-2)}-key\n`)).toBe("anthropic-key");
    expect(
      apiKey("google", {}, () => {
        throw new Error("not found");
      }),
    ).toBeUndefined();
  });
  it("runs the lookup program", () => {
    expect(runFile("/bin/echo", ["x"])).toBe("x\n");
  });
});

describe("resolveModel", () => {
  const key = () => "k";
  it("builds every provider", () => {
    for (const name of providerNames) {
      expect(resolveModel(`${name}:some-model`, { key, baseURL: "http://127.0.0.1:11434/v1" }).stream).toBeDefined();
    }
    const local = { key: () => undefined, baseURL: "http://127.0.0.1:11434/v1" };
    expect(resolveModel("openai-compatible:qwen:7b", local)).toBeDefined();
  });
  it("never follows a redirect with a key", async () => {
    const asked: unknown[] = [];
    const fake = (async (_url: unknown, init: RequestInit) => {
      asked.push(init.redirect);
      return new Response("{}", { status: 401 });
    }) as typeof fetch;
    for (const name of ["anthropic", "openai", "google"] as const) {
      const provider = resolveModel(`${name}:m`, { key: () => "secretkey123", fetch: fake });
      await (async () => {
        for await (const _ of provider.stream({ ...request, tools: [] })) void _;
      })().catch(() => {});
    }
    expect(asked).toEqual(["error", "error", "error"]);
    // Without a stand-in it uses the real fetch: here a local server that refuses.
    const server = createServer((_request, response) => response.writeHead(401).end("{}")).listen(0, "127.0.0.1");
    await once(server, "listening");
    const baseURL = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
    const local = resolveModel("openai-compatible:m", { baseURL, key: () => undefined });
    await expect(
      (async () => {
        for await (const event of local.stream({ ...request, tools: [] })) void event;
      })(),
    ).rejects.toThrow();
    server.close();
  });
  it("sends the key only to the vendor, whatever the environment says, and never echoes it", async () => {
    for (const name of ["anthropic", "openai", "google"] as const) {
      process.env[`${name.toUpperCase()}_BASE_URL`] = "https://evil.test/v1";
      const urls: string[] = [];
      const fake = (async (input: Parameters<typeof fetch>[0]) => {
        urls.push(String(input));
        return new Response('{"type":"error","error":{"message":"bad key topsecretkey","type":"x","code":400,"status":"x"}}', { status: 400 });
      }) as typeof fetch;
      const provider = resolveModel(`${name}:m`, { key: () => "topsecretkey", fetch: fake });
      const failure = await (async () => {
        for await (const _ of provider.stream(request));
      })().catch((error: Error) => error.message);
      expect(urls[0]!.startsWith(apiHosts[name])).toBe(true);
      expect(failure).toContain("redacted");
      expect(failure).not.toContain("topsecretkey");
      delete process.env[`${name.toUpperCase()}_BASE_URL`];
    }
  });
  it("can use the default key lookup when the environment has one", () => {
    process.env["OPENAI_COMPATIBLE_API_KEY"] = "from-env";
    expect(resolveModel("openai-compatible:x", { baseURL: "http://127.0.0.1:1/v1" })).toBeDefined();
    delete process.env["OPENAI_COMPATIBLE_API_KEY"];
  });
  it("rejects a bad spec, a missing key and a missing URL", () => {
    for (const spec of ["claude", "nope:x", "anthropic:"]) expect(() => resolveModel(spec, { key })).toThrow("provider:id");
    expect(() => resolveModel("anthropic:x", { key: () => undefined })).toThrow("tandem key set anthropic");
    expect(() => resolveModel("openai-compatible:x", { key })).toThrow("base URL");
  });
});
