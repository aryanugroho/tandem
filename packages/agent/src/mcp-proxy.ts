import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { createMcpHandler, Server } from "@modelcontextprotocol/server";
import type { Tool } from "@tandem/core";

const maxRequest = 4_000_000;
const digest = (text: string) => createHash("sha256").update(text).digest();

type Message = { id?: unknown; method?: string; params?: { requestId?: unknown } } | null;
function messagesIn(text: string): Message[] {
  try {
    return [JSON.parse(text) as Message | Message[]].flat();
  } catch {
    return [];
  }
}

/**
 * Offers a thread's MCP tools to an outside agent, on this machine only and for as long as the thread
 * runs. Each call goes through the tool Tandem's own threads use, so approvals and wrapping are the same.
 */
export async function serveTools(tools: Tool[], signal: AbortSignal) {
  const token = randomBytes(32).toString("base64url");
  const expected = digest(`Bearer ${token}`);
  // The agent puts "mcp__tandem__" in front of these, and a tool name may have 64 characters in all.
  const byName = new Map<string, Tool>();
  for (const [index, tool] of tools.entries()) {
    const name = tool.name.replace(/^mcp__/, "").slice(0, 51);
    byName.set(byName.has(name) ? `${name.slice(0, 47)}_${index}` : name, tool);
  }
  /** The tool calls under way, by the id the agent gave them. */
  const calls = new Map<unknown, AbortController>();

  const serve = (gone: AbortSignal) => {
    const server = new Server({ name: "tandem", version: "1" }, { capabilities: { tools: {} } });
    server.setRequestHandler("tools/list", () => ({
      tools: [...byName].map(([name, tool]) => ({ name, description: tool.description, inputSchema: { ...tool.parameters, type: "object" as const } })),
    }));
    server.setRequestHandler("tools/call", async (request) => {
      const say = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], isError });
      const tool = byName.get(request.params.name);
      if (!tool) return say("no such tool", true);
      return tool.run(request.params.arguments ?? {}, gone).then(say, (error: Error) => say(error.message, true));
    });
    return server;
  };

  const http = createServer((request, response) => {
    void (async () => {
      if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expected)) return void response.writeHead(401).end();
      // An agent that stops waiting must not have its call run when the user says yes later.
      const left = new AbortController();
      response.on("close", () => left.abort());
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        size += (chunk as Buffer).length;
        if (size > maxRequest) return void response.writeHead(413).end();
        chunks.push(chunk as Buffer);
      }
      const text = Buffer.concat(chunks).toString();
      // Giving up is said in a request of its own, which a server made per request would not connect to the call.
      for (const message of messagesIn(text)) {
        if (message?.method === "notifications/cancelled") calls.get(message.params?.requestId)?.abort();
        if (message?.method === "tools/call") {
          calls.set(message.id, left);
          response.on("close", () => calls.delete(message.id));
        }
      }
      const body = chunks.length ? { body: text } : {};
      const handler = createMcpHandler(() => serve(AbortSignal.any([signal, left.signal])));
      const headers = request.headers as Record<string, string>;
      const answer = await handler.fetch(new Request(`http://127.0.0.1${request.url}`, { method: request.method!, headers, ...body }));
      try {
        response.writeHead(answer.status, Object.fromEntries(answer.headers));
        if (answer.body) for await (const part of answer.body) response.write(part);
        response.end();
      } finally {
        await handler.close();
      }
    })().catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as { port: number };
  return {
    /** The name each tool is offered under, with the name it has in Tandem. */
    names: new Map([...byName].map(([name, tool]) => [name, tool.name])),
    url: `http://127.0.0.1:${port}/mcp`,
    token,
    close() {
      for (const call of calls.values()) call.abort();
      http.close();
      http.closeAllConnections();
    },
  };
}
