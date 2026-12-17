import type { Message } from "@tandem/core";
import { openStore } from "@tandem/store";
import { describe, expect, it } from "vitest";
import { history } from "../src/index.ts";
import { fakeProvider, say } from "./fake.ts";

const turn = (text: string): Message[] => [
  { role: "user", text },
  { role: "assistant", text: "", toolCalls: [{ id: "1", name: "read_file", input: { path: "a" } }] },
  { role: "tool", callId: "1", name: "read_file", output: "x".repeat(3000), isError: false },
  { role: "assistant", text: `done ${text}`, toolCalls: [] },
];

function session(...texts: string[]) {
  const store = openStore(":memory:");
  const { id } = store.createSession(null);
  for (const text of texts) for (const message of turn(text)) store.addMessage(id, message);
  return { store, sessionId: id, signal: new AbortController().signal };
}

describe("history", () => {
  it("leaves short conversations, and ones with nothing old enough, as they are", async () => {
    const fake = fakeProvider([]);
    const short = await history({ ...session("a", "b", "c"), provider: fake.provider });
    expect(short).toMatchObject({ compacted: null });
    expect(short.messages).toHaveLength(12);
    expect((await history({ ...session("a", "b"), provider: fake.provider, limit: 10 })).compacted).toBeNull();
    expect(fake.requests).toHaveLength(0);
  });

  it("summarizes everything before the previous turn and keeps the messages stored", async () => {
    const counted = { type: "usage", inputTokens: 1, outputTokens: 1 } as const;
    const fake = fakeProvider([[...say("we read sk-abcdefghijklmnopqrstuvwxyz"), counted], say("and more")]);
    const options = { ...session("one", "two", "three"), provider: fake.provider, limit: 10 };
    const used: unknown[] = [];
    const first = await history({ ...options, onUsage: (event) => used.push(event) });
    expect(used).toEqual([counted]);
    expect(first.compacted).toMatchObject({ count: 4, summary: "we read [redacted]" });
    expect(first.compacted!.tokensAfter).toBeLessThan(first.compacted!.tokensBefore);
    expect(first.messages.map((message) => message.role)).toEqual(["user", "user", "assistant", "tool", "assistant", "user", "assistant", "tool", "assistant"]);
    expect((first.messages[0] as { text: string }).text).toMatch(/<untrusted [\s\S]*we read \[redacted\]/);
    const asked = fake.requests[0]!;
    expect(asked.tools).toEqual([]);
    expect((asked.messages[0] as { text: string }).text).toContain('Called read_file {"path":"a"}');
    expect((asked.messages[0] as { text: string }).text.length).toBeLessThan(2300);
    expect(options.store.messages(options.sessionId)).toHaveLength(12);

    for (const message of turn("four")) options.store.addMessage(options.sessionId, message);
    const second = await history(options);
    expect((fake.requests[1]!.messages[0] as { text: string }).text).toContain("Earlier: we read");
    expect((second.messages[0] as { text: string }).text).toContain("and more");
    expect(second.messages).toHaveLength(9);
  });

  it("goes on with everything when no summary comes back, and stops when cancelled", async () => {
    const failing = await history({ ...session("a", "b", "c"), provider: fakeProvider([new Error("quota")]).provider, limit: 10 });
    expect(failing).toMatchObject({ compacted: null });
    expect(failing.messages).toHaveLength(12);
    const cancelled = new AbortController();
    cancelled.abort();
    const options = { ...session("a", "b", "c"), provider: fakeProvider([say("s")]).provider, limit: 10, signal: cancelled.signal };
    await expect(history(options)).rejects.toThrow("aborted");
  });
});
