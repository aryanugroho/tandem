import type { Message, ModelEvent, ModelRequest } from "@tandem/core";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { aiSdkProvider, apiKey, providerNames, resolveModel, toModelMessages } from "../src/index.ts";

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
  it("asks the real Keychain without failing when nothing is stored", () => {
    expect(["undefined", "string"]).toContain(typeof apiKey("openai-compatible", {}));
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
    expect(resolveModel("openai-compatible:x", { baseURL: local.baseURL })).toBeDefined();
  });
  it("rejects a bad spec, a missing key and a missing URL", () => {
    for (const spec of ["claude", "nope:x", "anthropic:"]) expect(() => resolveModel(spec, { key })).toThrow("provider:id");
    expect(() => resolveModel("anthropic:x", { key: () => undefined })).toThrow("tandem key set anthropic");
    expect(() => resolveModel("openai-compatible:x", { key })).toThrow("base URL");
  });
});
