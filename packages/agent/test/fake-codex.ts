// A stand-in for `codex app-server`: answers the JSON-RPC questions the way Codex does.
import { createInterface } from "node:readline";

const mode = process.argv[2] ?? "limits";
const answers: Record<string, unknown> = {
  limits: { rateLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 2051222400 }, secondary: { usedPercent: 12.5, windowDurationMins: 10080, resetsAt: 2051800000 } } },
  // Windows with no known length keep their place; one over 100 is blocked; a bad figure is left out.
  odd: { rateLimits: { primary: { usedPercent: 130, resetsAt: 0 }, secondary: { usedPercent: "x" } } },
  none: { rateLimits: null },
};

createInterface({ input: process.stdin }).on("line", (line) => {
  // Some builds print log lines that are not part of the protocol.
  process.stdout.write('starting up\n{"jsonrpc":"2.0","id":99,"result":{}}\n{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
  const message = JSON.parse(line) as { id?: number; method?: string };
  if (message.id === undefined) return;
  if (mode === "hang" && message.method !== "initialize") return;
  if (mode === "exit" && message.method !== "initialize") process.exit(3);
  if (mode === "stderr") (process.stderr.write("boom\n"), process.exit(4));
  if (mode === "bare") return void process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -1 } })}\n`);
  const reply = mode === "error" && message.method !== "initialize" ? { error: { code: -1, message: "not signed in" } } : { result: message.method === "initialize" ? {} : answers[mode] };
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, ...reply })}\n`);
});
