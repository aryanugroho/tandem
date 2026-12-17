import type { AgentEvent, ModelEvent, ModelProvider, ModelRequest } from "@tandem/core";

/** A provider that replays one scripted turn per call. */
export function fakeProvider(turns: (ModelEvent[] | Error)[]) {
  const requests: ModelRequest[] = [];
  const provider: ModelProvider = {
    async *stream(request) {
      requests.push({ ...request, messages: [...request.messages] });
      const turn = turns.shift() ?? new Error("no more turns");
      if (turn instanceof Error) throw turn;
      yield* turn;
    },
  };
  return { provider, requests };
}

export const say = (text: string): ModelEvent[] => [{ type: "text", text }];
export const callTool = (name: string, input: unknown, id = "1"): ModelEvent[] => [
  { type: "tool-call", call: { id, name, input } },
];

export async function collect(events: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const all: AgentEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}
