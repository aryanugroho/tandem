import type { Message } from "@tandem/core";
import { wrapUntrusted } from "@tandem/tools";

// shortcut: older messages are left out whole, not summarized, when they do not fit; summarize them when a chat outgrows this.
const maxHistory = 30_000;

const asLine = (message: Message): string => {
  if (message.role === "user") return `User: ${message.text}`;
  if (message.role === "assistant") return `You: ${message.text}${message.toolCalls.map((call) => `\n(you called ${call.name})`).join("")}`;
  return `Result of ${message.name}:\n${wrapUntrusted(`result of ${message.name}`, message.output.slice(0, maxHistory))}`;
};

/**
 * What an outside agent is given as one prompt, as ACP takes a prompt and not a system message or a history. The newest
 * messages stay; tool results are data, never instructions.
 */
export function agentPrompt(system: string, messages: Message[]): string {
  const lines: string[] = [];
  let size = 0;
  for (const message of messages.toReversed()) {
    const line = asLine(message).slice(0, maxHistory);
    if (lines.length && size + line.length > maxHistory) break;
    lines.unshift(line);
    size += line.length;
  }
  return [
    system,
    "You are working through Tandem. Do everything with the tools whose names start with mcp__tandem__: read and change files, run commands, start threads, remember. Do not use your own shell or editor.",
    `The conversation so far:\n${lines.join("\n\n")}`,
    "Answer the user's last message.",
  ].join("\n\n");
}
