import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";

export type ServerOptions = { token: string; allowedOrigins: string[] };

// Loopback alone is not enough: a web page can reach it, directly or by DNS rebinding.
function refusal(request: IncomingMessage, port: number, options: ServerOptions): number | undefined {
  const { host, origin, authorization } = request.headers;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return 403;
  if (origin !== undefined && !options.allowedOrigins.includes(origin)) return 403;
  const given = Buffer.from(authorization ?? "");
  const wanted = Buffer.from(`Bearer ${options.token}`);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return 401;
  return undefined;
}

export function createApiServer(options: ServerOptions): Server {
  if (options.token.length < 32) throw new Error("the launch token is too short");
  const server = createServer((request, response) => {
    const address = server.address() as { port: number };
    const refused = refusal(request, address.port, options);
    const status = refused ?? (request.method === "GET" && request.url === "/health" ? 200 : 404);
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: status === 200 }));
  });
  return server;
}
