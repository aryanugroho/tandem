import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export type Handler = (request: IncomingMessage, response: ServerResponse) => Promise<void>;
export type ServerOptions = { token: string; allowedOrigins: string[]; handle: Handler };

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

// Loopback alone is not enough: a web page can reach it, directly or by DNS rebinding.
function refusal(request: IncomingMessage, port: number, options: ServerOptions): number | undefined {
  const { host, origin, authorization } = request.headers;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return 403;
  if (origin !== undefined && !options.allowedOrigins.includes(origin)) return 403;
  // A preflight cannot carry the token. It gets headers only, and only for an allowed origin.
  if (request.method === "OPTIONS" && origin !== undefined) return undefined;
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
    if (refused) return sendJson(response, refused, { error: "refused" });
    const { origin } = request.headers;
    // The desktop webview is another origin than this server.
    if (origin !== undefined) {
      response.setHeader("access-control-allow-origin", origin);
      response.setHeader("vary", "origin");
      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          "access-control-allow-methods": "GET, POST",
          "access-control-allow-headers": "authorization, content-type, x-file-name",
        });
        return void response.end();
      }
    }
    options.handle(request, response).catch((error: unknown) => {
      // Only messages we wrote for the caller leave the process.
      const known = error instanceof HttpError;
      sendJson(response, known ? error.status : 500, { error: known ? error.message : "internal error" });
    });
  });
  return server;
}
