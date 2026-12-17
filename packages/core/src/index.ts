export type ToolCall = { id: string; name: string; input: unknown };

/** Provider-neutral history, so a conversation can continue on another model. */
export type Message =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; toolCalls: ToolCall[] }
  | { role: "tool"; callId: string; name: string; output: string; isError: boolean };

export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };

export type Usage = { inputTokens: number; outputTokens: number };

export type ModelEvent =
  | { type: "text"; text: string }
  | { type: "tool-call"; call: ToolCall }
  | ({ type: "usage" } & Usage);

export type ModelRequest = { system: string; messages: Message[]; tools: ToolSpec[]; signal: AbortSignal };

export interface ModelProvider {
  stream(request: ModelRequest): AsyncIterable<ModelEvent>;
}

export type Tool = ToolSpec & { run(input: unknown, signal: AbortSignal): Promise<string> };

export type PlanTask = { title: string; brief: string };

export type AgentEvent =
  | { type: "user"; text: string }
  | { type: "context"; files: string[] }
  | { type: "plan"; planId: string; tasks: PlanTask[] }
  | { type: "plan-answer"; planId: string; approved: boolean }
  | { type: "thread-start"; title: string; brief: string }
  | { type: "thread-end"; status: "completed" | "failed" | "cancelled" }
  | { type: "text"; text: string }
  | { type: "tool-start"; call: ToolCall }
  | { type: "tool-end"; callId: string; name: string; isError: boolean; durationMs: number }
  | ({ type: "usage" } & Usage)
  | { type: "done"; text: string }
  | { type: "cancelled" }
  | { type: "failed"; reason: string };
