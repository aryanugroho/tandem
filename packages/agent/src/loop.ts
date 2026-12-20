import type { AgentEvent, Message, ModelProvider, Tool, ToolCall } from "@tandem/core";
import { redact } from "@tandem/tools";

export type AgentOptions = {
  provider: ModelProvider;
  system: string;
  /** Appended to as the run goes, so the caller can persist it. */
  messages: Message[];
  tools: Tool[];
  signal?: AbortSignal;
  maxSteps?: number;
  maxToolOutput?: number;
  /** Asked after each round of tool results: words to hand the model before its next step. */
  inbox?(): string[];
  /** Awaited after each round, once the inbox is read: resolves when the run may go on. */
  hold?(): Promise<void>;
};

const reasonOf = (error: unknown) => redact(error instanceof Error ? error.message : String(error));

/** The native loop: call the model, run the tools it asks for, repeat until it stops asking. */
export async function* runAgent(options: AgentOptions): AsyncGenerator<AgentEvent> {
  const { provider, system, messages, tools, maxSteps = 25, maxToolOutput = 32_000 } = options;
  const signal = options.signal ?? new AbortController().signal;
  const specs = tools.map(({ name, description, parameters }) => ({ name, description, parameters }));
  try {
    for (let step = 0; step < maxSteps; step++) {
      signal.throwIfAborted();
      let text = "";
      const toolCalls: ToolCall[] = [];
      for await (const event of provider.stream({ system, messages, tools: specs, signal })) {
        if (event.type === "text") text += event.text;
        if (event.type === "tool-call") toolCalls.push(event.call);
        else yield event;
      }
      signal.throwIfAborted();
      messages.push({ role: "assistant", text, toolCalls });
      if (toolCalls.length === 0) {
        yield { type: "done", text };
        return;
      }
      // Every call gets a result, also after a cancel, or the history cannot be replayed.
      for (const call of toolCalls) {
        yield { type: "tool-start", call };
        const started = performance.now();
        let output: string;
        let isError = false;
        try {
          signal.throwIfAborted();
          const tool = tools.find((candidate) => candidate.name === call.name);
          if (!tool) throw new Error(`unknown tool ${call.name}`);
          output = await tool.run(call.input, signal);
        } catch (error) {
          output = reasonOf(error);
          isError = true;
        }
        if (output.length > maxToolOutput) output = `${output.slice(0, maxToolOutput)}\n[output truncated]`;
        messages.push({ role: "tool", callId: call.id, name: call.name, output, isError });
        const durationMs = Math.round(performance.now() - started);
        const shown =
          call.name === "run_command" ? { output } : call.name.startsWith("mcp__") ? { output: redact(output.slice(0, 4_000)) } : {};
        yield { type: "tool-end", callId: call.id, name: call.name, isError, durationMs, ...shown };
      }
      const takeInbox = () => {
        for (const text of options.inbox?.() ?? []) messages.push({ role: "user", text });
      };
      takeInbox();
      await options.hold?.();
      // Words sent while it was paused go with the next step, not a round later.
      takeInbox();
    }
    yield { type: "failed", reason: `stopped after ${maxSteps} steps` };
  } catch (error) {
    yield signal.aborted ? { type: "cancelled" } : { type: "failed", reason: reasonOf(error) };
  }
}
