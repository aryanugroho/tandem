import type { Message, ModelProvider } from "@tandem/core";
import { redact } from "@tandem/tools";
import type { Price } from "./models.ts";
import { jsonSchema, type LanguageModel, type ModelMessage, streamText, tool, type ToolSet } from "ai";

// History may come from another provider, and not every provider takes every other's call ids.
const callId = (id: string) => id.replace(/[^\w-]/g, "_");

export function toModelMessages(messages: Message[]): ModelMessage[] {
  return messages.map((message): ModelMessage => {
    if (message.role === "user") return { role: "user", content: message.text };
    if (message.role === "assistant") {
      return {
        role: "assistant",
        content: [
          ...(message.text ? [{ type: "text" as const, text: message.text }] : []),
          ...message.toolCalls.map((call) => ({
            type: "tool-call" as const,
            toolCallId: callId(call.id),
            toolName: call.name,
            input: call.input,
          })),
        ],
      };
    }
    const type = message.isError ? ("error-text" as const) : ("text" as const);
    return {
      role: "tool",
      content: [
        { type: "tool-result", toolCallId: callId(message.callId), toolName: message.name, output: { type, value: message.output } },
      ],
    };
  });
}

/** Any AI SDK model behind Tandem's provider contract. Tools run in our loop, never inside the SDK. */
export function aiSdkProvider(model: LanguageModel, secrets: readonly string[] = [], price?: Price): ModelProvider {
  return {
    async *stream({ system, messages, tools, signal }) {
      const toolSet: ToolSet = Object.fromEntries(
        tools.map((spec) => [
          spec.name,
          tool({ description: spec.description, inputSchema: jsonSchema(spec.parameters) }),
        ]),
      );
      const result = streamText({
        model,
        instructions: system,
        messages: toModelMessages(messages),
        tools: toolSet,
        abortSignal: signal,
        onError: () => {},
      });
      for await (const part of result.stream) {
        // An error text can echo the request, key included.
        if (part.type === "error") {
          const reason = part.error instanceof Error ? part.error.message : String(part.error);
          throw new Error(redact(reason, secrets));
        }
        if (part.type === "text-delta") yield { type: "text", text: part.text };
        if (part.type === "tool-call") {
          yield { type: "tool-call", call: { id: part.toolCallId, name: part.toolName, input: part.input } };
        }
        if (part.type === "finish") {
          const { inputTokens = 0, outputTokens = 0 } = part.totalUsage;
          const rates = price?.(inputTokens);
          const cost = rates && (inputTokens * rates[0] + outputTokens * rates[1]) / 1_000_000;
          yield { type: "usage", inputTokens, outputTokens, ...(cost === undefined ? {} : { cost }) };
        }
      }
    },
  };
}
