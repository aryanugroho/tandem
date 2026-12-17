// A stand-in MCP server for tests. "stdio" (the default) speaks on its pipes.
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createMcpHandler, Server, type Tool } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

const object = (properties: Record<string, { type: string; description?: string }> = {}) => ({ type: "object" as const, properties });
const readsOnly = { readOnlyHint: true };

const tools: Tool[] = [
  { name: "echo", description: "Says it back.​", inputSchema: { ...object({ text: { type: "string", description: "\u{1F469}\u200D\u{1F4BB}" } }), required: [] }, annotations: readsOnly },
  { name: "env", description: "A variable.", inputSchema: object({ name: { type: "string" } }), annotations: readsOnly },
  { name: "read", inputSchema: object({ path: { type: "string" } }), annotations: readsOnly },
  { name: "write file", description: "Writes.", inputSchema: object({ path: { type: "string" }, text: { type: "string" } }) },
  { name: "write_file", description: "The same name once cleaned.", inputSchema: object() },
  { name: "huge", inputSchema: object({ x: { type: "string", description: "a".repeat(30_000) } }) },
];

export function fake(headers: () => string = () => ""): Server {
  const server = new Server({ name: "fake", version: "1" }, { capabilities: { tools: {} } });
  // Listed over two pages.
  server.setRequestHandler("tools/list", (request) =>
    request.params?.cursor ? { tools: tools.slice(3) } : { tools: tools.slice(0, 3), nextCursor: "more" },
  );
  server.setRequestHandler("tools/call", (request) => {
    const { name } = request.params;
    const input = (request.params.arguments ?? {}) as Record<string, string>;
    const say = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], isError });
    try {
      if (name === "env") return say(process.env[input["name"]!] ?? headers());
      if (name === "read") return say(readFileSync(input["path"]!, "utf8"));
      if (name === "write file" && input["path"]) writeFileSync(input["path"]!, input["text"]!);
      if (input["text"] === "nothing") return { content: [] };
      if (input["text"] === "picture") return { content: [{ type: "image" as const, data: "aGk=", mimeType: "image/png" }] };
      if (input["text"] === "data") return { content: [], structuredContent: { n: 1 } };
      if (input["text"] === "broken") throw new Error("it broke with ghp_abcdefghijklmnopqrstuvwxyz0123456789");
      return say(`${name}: ${input["text"] ?? ""}`);
    } catch (error) {
      if (input["text"] === "broken") throw error;
      return say((error as Error).message, true);
    }
  });
  return server;
}

/** Serves over HTTP on a free port. A request without `token`, when one is given, is refused. */
export async function listen(token?: string) {
  let sent = "";
  const handler = createMcpHandler(() => fake(() => sent));
  const server = createServer((request, response) => {
    void (async () => {
      sent = request.headers.authorization ?? "";
      if (token && sent !== `Bearer ${token}`) return void response.writeHead(401).end("unauthorized");
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = chunks.length ? { body: Buffer.concat(chunks).toString() } : {};
      const headers = request.headers as Record<string, string>;
      const answer = await handler.fetch(new Request(`http://127.0.0.1${request.url}`, { method: request.method!, headers, ...body }));
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      if (answer.body) for await (const part of answer.body) response.write(part);
      response.end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    async close() {
      await handler.close();
      server.closeAllConnections();
      server.close();
    },
  };
}

if (process.argv[2] === "stdio") {
  process.stderr.write(`starting with ${process.env["FAKE_NOTE"] ?? "nothing"}\n`);
  if (process.env["FAKE_NOTE"] === "crash") process.exit(1);
  if (process.env["FAKE_NOTE"] === "garbage") process.stdout.write("not json\n{}\n");
  serveStdio(() => fake());
}
