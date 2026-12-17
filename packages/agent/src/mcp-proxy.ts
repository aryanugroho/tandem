import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { createMcpHandler, Server } from "@modelcontextprotocol/server";
import type { Tool } from "@tandem/core";

const maxRequest = 4_000_000;
const digest = (text: string) => createHash("sha256").update(text).digest();

/**
 * Offers a thread's MCP tools to an outside agent, on this machine only and for as long as the thread
 * runs. Each call goes through the tool Tandem's own threads use, so approvals and wrapping are the same.
 */
export async function serveTools(tools: Tool[], signal: AbortSignal) {
  const token = randomBytes(32).toString("base64url");
  const expected = digest(`Bearer ${token}`);
  // The agent puts its own prefix in front of these.
  const byName = new Map(tools.map((tool) => [tool.name.replace(/^mcp__/, ""), tool]));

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
      const body = chunks.length ? { body: Buffer.concat(chunks).toString() } : {};
      const handler = createMcpHandler(() => serve(AbortSignal.any([signal, left.signal])));
      const headers = request.headers as Record<string, string>;
      const answer = await handler.fetch(new Request(`http://127.0.0.1${request.url}`, { method: request.method!, headers, ...body }));
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      if (answer.body) for await (const part of answer.body) response.write(part);
      response.end();
      await handler.close();
    })().catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    token,
    close() {
      http.close();
      http.closeAllConnections();
    },
  };
}
