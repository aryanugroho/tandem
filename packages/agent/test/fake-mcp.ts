// A stand-in MCP server for tests. "stdio" (the default) speaks on its pipes.
import { createHash } from "node:crypto";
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
  { name: "events", description: "Gives back the text it is sent, as a watch would read it.", inputSchema: object({ text: { type: "string" } }), annotations: readsOnly },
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
      if (name === "events") return say(input["text"] ?? "");
      if (name === "write file" && input["path"]) writeFileSync(input["path"]!, input["text"]!);
      if (input["text"] === "nothing") return { content: [] };
      if (input["text"] === "picture") return { content: [{ type: "image" as const, data: "aGk=", mimeType: "image/png" }] };
      if (input["text"] === "both") return { content: [{ type: "text" as const, text: "[1," }, { type: "text" as const, text: "2]" }], structuredContent: { items: [{ id: 1 }] } };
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

/** The same server behind OAuth: registration, a sign-in page that says yes, and tokens that can be spent. */
export async function listenOAuth() {
  const state = {
    access: "",
    refresh: "",
    issued: 0,
    challenge: "",
    /** What the sign-in page answers with instead of a code. */
    answer: {} as Record<string, string>,
    /** Gives no refresh token, so a sign-in lasts as long as its token. */
    lasting: false,
    /** Where the metadata sends the browser. */
    page: "",
    /** Every address asked for. */
    asked: [] as string[],
  };
  let base = "";
  let sent = "";
  const handler = createMcpHandler(() => fake(() => sent));
  const json = (response: import("node:http").ServerResponse, status: number, body: unknown) =>
    void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url!, base);
      state.asked.push(url.pathname);
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks).toString();
      if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) return json(response, 200, { resource: `${base}/mcp`, authorization_servers: [base] });
      if (url.pathname.startsWith("/.well-known/oauth-authorization-server")) {
        return json(response, 200, {
          issuer: base,
          authorization_endpoint: state.page || `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        });
      }
      if (url.pathname === "/register") return json(response, 201, { ...(JSON.parse(body) as object), client_id: "tandem-test" });
      if (url.pathname === "/authorize") {
        state.challenge = url.searchParams.get("code_challenge")!;
        const back = new URL(url.searchParams.get("redirect_uri")!);
        for (const [name, value] of Object.entries({ state: url.searchParams.get("state")!, code: "the-code", ...state.answer })) back.searchParams.set(name, value);
        if (state.answer["error"]) back.searchParams.delete("code");
        return void response.writeHead(302, { location: back.href }).end();
      }
      if (url.pathname === "/token") {
        const form = new URLSearchParams(body);
        const verified =
          form.get("grant_type") === "refresh_token"
            ? form.get("refresh_token") === state.refresh
            : form.get("code") === "the-code" && createHash("sha256").update(form.get("code_verifier")!).digest("base64url") === state.challenge;
        if (!verified) return json(response, 400, { error: "invalid_grant" });
        state.issued += 1;
        state.access = `access-token-${state.issued}`;
        state.refresh = `refresh-token-${state.issued}`;
        const renewal = state.lasting ? {} : { refresh_token: state.refresh };
        return json(response, 200, { access_token: state.access, ...renewal, token_type: "Bearer", expires_in: 3600 });
      }
      sent = request.headers.authorization ?? "";
      if (!state.access || sent !== `Bearer ${state.access}`) {
        return void response.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` }).end("unauthorized");
      }
      const headers = request.headers as Record<string, string>;
      const answer = await handler.fetch(new Request(url, { method: request.method!, headers, ...(body ? { body } : {}) }));
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      if (answer.body) for await (const part of answer.body) response.write(part);
      response.end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    url: `${base}/mcp`,
    state,
    async close() {
      await handler.close();
      server.closeAllConnections();
      server.close();
    },
  };
}
