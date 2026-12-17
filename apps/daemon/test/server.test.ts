import { request } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApiServer } from "../src/server.ts";
import { start } from "../src/start.ts";

let daemon: Awaited<ReturnType<typeof start>>;
beforeAll(async () => {
  daemon = await start();
});
afterAll(() => {
  daemon.server.close();
});

function call(headers: Record<string, string> = {}, path = "/health", method = "GET", authorize = true): Promise<number> {
  return new Promise((resolve, reject) => {
    const options = { host: "127.0.0.1", port: daemon.port, path, method };
    const auth: Record<string, string> = authorize ? { authorization: `Bearer ${daemon.token}` } : {};
    request({ ...options, headers: { ...auth, ...headers } }, (response) => {
      response.resume();
      resolve(response.statusCode!);
    })
      .on("error", reject)
      .end();
  });
}

describe("daemon API", () => {
  it("answers the app", async () => {
    expect(await call()).toBe(200);
    expect(await call({ host: `localhost:${daemon.port}`, origin: "tauri://localhost" })).toBe(200);
    expect(await call({}, "/nope")).toBe(404);
    expect(await call({}, "/health", "POST")).toBe(404);
  });
  it("refuses other callers", async () => {
    expect(await call({ host: "evil.test" })).toBe(403);
    expect(await call({ origin: "https://evil.test" })).toBe(403);
    expect(await call({}, "/health", "GET", false)).toBe(401);
    expect(await call({ authorization: `Bearer ${"0".repeat(64)}` })).toBe(401);
  });
  it("refuses a weak token", () => {
    expect(() => createApiServer({ token: "short", allowedOrigins: [] })).toThrow("too short");
  });
});
