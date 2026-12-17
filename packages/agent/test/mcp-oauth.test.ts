import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectMcp, type McpHost } from "../src/mcp.ts";
import type { McpServer } from "../src/mcp-config.ts";
import { canSignIn, isSafeAddress, type OAuthKeep, type OAuthSaved, safeFetch, signInMcp, storedAuth } from "../src/mcp-oauth.ts";
import { listenOAuth } from "./fake-mcp.ts";

const root = mkdtempSync(path.join(tmpdir(), "tandem-oauth-test-"));
let remote: Awaited<ReturnType<typeof listenOAuth>>;
beforeAll(async () => (remote = await listenOAuth()));
afterAll(async () => {
  await remote.close();
  rmSync(root, { recursive: true, force: true });
});

function memory(): OAuthKeep & { saved: OAuthSaved } {
  const keep = {
    saved: {} as OAuthSaved,
    read: () => keep.saved,
    write: (saved: OAuthSaved) => void (keep.saved = saved),
    clear: () => void (keep.saved = {}),
  };
  return keep;
}
const server = (over: Partial<McpServer> = {}): McpServer => ({
  id: "remote",
  name: "Remote",
  from: ["Tandem"],
  scope: "global",
  command: null,
  url: remote.url,
  sse: false,
  env: {},
  headers: {},
  ...over,
});
/** The browser: follows the sign-in page back to Tandem. */
const browse = async (url: string) => void (await (await fetch(url)).text());
const signal = () => new AbortController().signal;

describe("signing in to a server", () => {
  it("opens the browser once, then connects and renews without it", async () => {
    const keep = memory();
    let opened = 0;
    const host: McpHost = { home: path.join(root, "homes"), denied: [], secret: () => undefined, env: { HOME: root }, oauth: () => keep };
    const open = () => connectMcp(server(), { host, folders: [], signal: signal() });

    // Signed out, a connection says so and opens nothing.
    await expect(open()).rejects.toMatchObject({ signIn: true, message: expect.stringContaining("Sign in under Settings") });
    await signInMcp({ url: remote.url, keep, browse: (url) => (opened++, browse(url)), signal: signal() });
    expect([opened, keep.saved.tokens?.access_token, keep.saved.client?.client_id]).toEqual([1, "access-token-1", "tandem-test"]);

    const connection = await open();
    // The token it sends is never shown back.
    expect((await connection.call("env", { name: "NOT_A_VARIABLE" }, signal())).text).toBe("Bearer [redacted]");

    remote.state.access = "another";
    expect((await connection.call("env", { name: "NOT_A_VARIABLE" }, signal())).text).toBe("Bearer [redacted]");
    expect(keep.saved.tokens?.access_token).toBe("access-token-2");
    await connection.close();

    // Once the sign-in is over there, it is dropped here and nothing opens.
    [remote.state.access, remote.state.refresh] = ["gone", "gone"];
    remote.state.asked.length = 0;
    await expect(open()).rejects.toMatchObject({ signIn: true });
    expect(keep.saved.tokens).toBeUndefined();
    expect(remote.state.asked).not.toContain("/authorize");
    expect(opened).toBe(1);
  });

  it("is offered only where nothing else would be sent to the sign-in server", () => {
    expect(canSignIn(server())).toBe(true);
    expect(canSignIn(server({ headers: { "X-Key": "${KEY}" } }))).toBe(false);
    expect(canSignIn(server({ url: "https://${MCP_HOST:-a.example}/mcp" }))).toBe(false);
    expect(canSignIn(server({ url: null, command: ["x"] }))).toBe(false);
    for (const [url, safe] of [["https://a.example", true], ["http://localhost:1", true], ["http://a.example", false], ["file:///etc/passwd", false]] as const) {
      expect(isSafeAddress(new URL(url))).toBe(safe);
    }
  });

  it("keeps a newer sign-in, and a sign-out, when an older connection gives up or renews", () => {
    const token = (access_token: string) => ({ access_token, token_type: "Bearer" });
    const keep = memory();
    keep.saved = { tokens: token("old") };
    const hidden: string[] = [];
    const provider = storedAuth(keep, keep.saved, (tokens) => hidden.push(tokens.access_token));

    keep.saved = { tokens: token("new") };
    provider.invalidateCredentials!("tokens");
    expect([keep.saved.tokens?.access_token, hidden]).toEqual(["new", ["new"]]);

    keep.saved = { tokens: token("signed in again") };
    provider.saveTokens(token("late"));
    expect(keep.saved.tokens?.access_token).toBe("signed in again");
    keep.clear();
    provider.saveTokens(token("later"));
    expect(keep.saved).toEqual({});
    provider.invalidateCredentials!("all");
    expect(keep.saved).toEqual({});
  });

  it("gives up on a server that never answers", async () => {
    const silent = createServer(() => {});
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(silent.address() as { port: number }).port}/mcp`;
    await expect(signInMcp({ url, keep: memory(), browse, signal: signal(), timeout: 300 })).rejects.toThrow();
    silent.closeAllConnections();
    silent.close();
  });

  it("sends no code or token in the clear", async () => {
    await expect(safeFetch("http://a.example/token")).rejects.toThrow("https address");
  });

  it("refuses an answer it did not ask for, a no, and a page that is not the web", async () => {
    const keep = memory();
    const sign = (over: Partial<Parameters<typeof signInMcp>[0]> = {}) => signInMcp({ url: remote.url, keep, browse, signal: signal(), ...over });
    await expect(sign({ url: "http://a.example/mcp" })).rejects.toThrow("https address");

    remote.state.answer = { state: "forged" };
    const seen: string[] = [];
    await expect(
      sign({ timeout: 500, browse: async (url) => void seen.push(await (await fetch(url)).text()) }),
    ).rejects.toThrow("did not answer");
    expect(seen).toEqual(["Tandem did not ask for this."]);

    remote.state.answer = { error: "access_denied" };
    await expect(sign()).rejects.toThrow("refused");
    remote.state.answer = { iss: new URL(remote.url).origin };

    remote.state.page = "custom-app://open";
    await expect(sign()).rejects.toThrow(/https|not allowed|unsafe|scheme/i);
    remote.state.page = "";

    const leaving = new AbortController();
    await expect(sign({ signal: leaving.signal, browse: () => leaving.abort() })).rejects.toThrow("cancelled");
    await expect(sign({ signal: leaving.signal })).rejects.toThrow();
    expect(keep.saved).toEqual({});

    // A server that gives nothing to renew with: the token alone is kept and hidden.
    remote.state.lasting = true;
    await sign();
    expect(keep.saved.tokens).toBeDefined();
    const host: McpHost = { home: path.join(root, "homes"), denied: [], secret: () => undefined, env: { HOME: root }, oauth: () => keep };
    await (await connectMcp(server(), { host, folders: [], signal: signal() })).close();
    [remote.state.lasting, remote.state.answer] = [false, {}];
  });

  it("forgets only what the server calls spent", () => {
    const keep = memory();
    const saved: OAuthSaved = { client: { client_id: "c" }, tokens: { access_token: "a", token_type: "Bearer" } };
    const provider = storedAuth(keep, saved, () => {});
    keep.saved = saved;
    provider.invalidateCredentials!("verifier");
    provider.invalidateCredentials!("discovery");
    expect(keep.saved).toBe(saved);
    provider.invalidateCredentials!("all");
    expect(keep.saved).toEqual({ client: { client_id: "c" } });
    storedAuth(keep, {}, () => {}).invalidateCredentials!("tokens");
    expect(keep.saved).toEqual({});
    expect([provider.codeVerifier(), provider.saveCodeVerifier("x")]).toEqual(["", undefined]);
  });
});
