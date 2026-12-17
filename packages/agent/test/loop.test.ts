import type { Message, Tool } from "@tandem/core";
import { describe, expect, it } from "vitest";
import { runAgent } from "../src/index.ts";
import { callTool, collect, fakeProvider, say } from "./fake.ts";

const echo: Tool = {
  name: "echo",
  description: "echo",
  parameters: {},
  run: async (input) => {
    if (input === "boom") throw new Error("boom");
    if (input === "odd") throw "odd";
    return String(input);
  },
};
const ask = (text: string): Message[] => [{ role: "user", text }];

describe("runAgent", () => {
  it("runs tools and feeds results back until the model stops", async () => {
    const usage = { type: "usage", inputTokens: 3, outputTokens: 4 } as const;
    const { provider, requests } = fakeProvider([callTool("echo", "hi"), [...say("done"), usage]]);
    const messages = ask("go");
    const events = await collect(runAgent({ provider, system: "s", messages, tools: [echo] }));
    expect(events.map((event) => event.type)).toEqual(["tool-start", "tool-end", "text", "usage", "done"]);
    expect(requests[1]!.messages.at(-1)).toMatchObject({ role: "tool", output: "hi", isError: false });
    expect(messages.at(-1)).toEqual({ role: "assistant", text: "done", toolCalls: [] });
  });

  it("reports tool errors and unknown tools to the model, and truncates long output", async () => {
    const { provider } = fakeProvider([
      [...callTool("echo", "boom", "1"), ...callTool("echo", "odd", "2"), ...callTool("nope", 1, "3")],
      callTool("echo", "abcdef"),
      say("ok"),
    ]);
    const messages = ask("go");
    await collect(runAgent({ provider, system: "s", messages, tools: [echo], maxToolOutput: 3 }));
    const outputs = messages.flatMap((message) => (message.role === "tool" ? [message.output] : []));
    expect(outputs[0]).toBe("boo\n[output truncated]");
    expect(outputs[1]).toBe("odd");
    expect(outputs[2]).toBe("unk\n[output truncated]");
    expect(outputs[3]).toBe("abc\n[output truncated]");
  });

  it("stops at the step limit and on provider failure", async () => {
    const limited = fakeProvider([callTool("echo", "a")]);
    const events = await collect(
      runAgent({ provider: limited.provider, system: "s", messages: ask("go"), tools: [echo], maxSteps: 1 }),
    );
    expect(events.at(-1)).toEqual({ type: "failed", reason: "stopped after 1 steps" });

    const broken = fakeProvider([new Error("rate limited")]);
    const failed = await collect(runAgent({ provider: broken.provider, system: "s", messages: ask("go"), tools: [] }));
    expect(failed).toEqual([{ type: "failed", reason: "rate limited" }]);
  });

  it("cancels, keeping a result for every requested call", async () => {
    const controller = new AbortController();
    const stop: Tool = { ...echo, name: "stop", run: async () => (controller.abort(), "stopped") };
    const { provider } = fakeProvider([[...callTool("stop", 0, "1"), ...callTool("echo", "x", "2")]]);
    const messages = ask("go");
    const events = await collect(
      runAgent({ provider, system: "s", messages, tools: [stop, echo], signal: controller.signal }),
    );
    expect(events.at(-1)).toEqual({ type: "cancelled" });
    expect(messages.filter((message) => message.role === "tool")).toHaveLength(2);
  });
  it("keeps a command's output with its event, and no other tool's", async () => {
    const tool = (name: string) => ({ name, description: "", parameters: {}, run: async () => "printed" });
    const fake = fakeProvider([callTool("run_command", {}), callTool("read_file", {}), say("done")]);
    const run = runAgent({ provider: fake.provider, system: "", messages: [], tools: [tool("run_command"), tool("read_file")] });
    const ends = (await collect(run)).flatMap((event) => (event.type === "tool-end" ? [event.output] : []));
    expect(ends).toEqual(["printed", undefined]);
  });
});
