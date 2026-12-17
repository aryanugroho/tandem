import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createApiServer } from "./server.ts";

/** Starts on a free loopback port with a fresh token for this launch. */
export async function start() {
  const token = randomBytes(32).toString("hex");
  const server = createApiServer({ token, allowedOrigins: ["tauri://localhost"] });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  return { server, port, token };
}
