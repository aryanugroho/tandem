import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { auth, type OAuthClientProvider, type StoredOAuthClientInformation, type StoredOAuthTokens } from "@modelcontextprotocol/client";
import { type McpServer, variablesOf } from "./mcp-config.ts";

export type OAuthSaved = { client?: StoredOAuthClientInformation; tokens?: StoredOAuthTokens };
/** Where one server definition's sign-in is kept. */
export type OAuthKeep = { read(): OAuthSaved; write(saved: OAuthSaved): void; clear(): void };

/**
 * A server over HTTP with a fixed address and no headers. The sign-in server would be sent the headers, and a
 * variable in the address could send the token somewhere else later.
 */
export const canSignIn = (server: McpServer) => server.url !== null && !Object.keys(server.headers).length && !variablesOf(server).length;

/** Where a sign-in may be sent: over TLS, or to this machine. */
export function isSafeAddress(url: URL): boolean {
  return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
}

/** For requests that carry a code or a token: over TLS or to this machine, and never sent on elsewhere. */
export async function safeFetch(url: string | URL, init?: RequestInit): Promise<Response> {
  if (!isSafeAddress(new URL(url))) throw new Error("signing in needs an https address");
  return fetch(url, { ...init, redirect: "error" });
}

const metadata = (redirect: string) => ({
  client_name: "Tandem",
  redirect_uris: [redirect],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
});

/** For connecting with a sign-in already made. It can renew it, and never opens a browser. */
export function storedAuth(keep: OAuthKeep, saved: OAuthSaved, renewed: (tokens: StoredOAuthTokens) => void): OAuthClientProvider {
  let now = saved;
  return {
    // Its warnings can name what a server said.
    sdkLogger: {},
    redirectUrl: "http://127.0.0.1/callback",
    clientMetadata: metadata("http://127.0.0.1/callback"),
    clientInformation: () => now.client,
    tokens: () => now.tokens,
    saveTokens(tokens) {
      const last = now.tokens?.access_token;
      now = { ...now, tokens };
      renewed(tokens);
      // Signed out, or in again, while this connection was open: what is kept is newer.
      if (keep.read().tokens?.access_token === last) keep.write(now);
    },
    // Signing in is for the user to start, in Settings: the connection fails as refused.
    redirectToAuthorization() {},
    saveCodeVerifier() {},
    codeVerifier: () => "",
    invalidateCredentials(scope) {
      if (scope === "verifier" || scope === "discovery") return;
      // Another connection renewed first, so only this one's copy is spent: take the newer one.
      const kept = keep.read();
      if (kept.tokens?.access_token !== now.tokens?.access_token) {
        now = kept;
        if (kept.tokens) renewed(kept.tokens);
        return;
      }
      now = now.client ? { client: now.client } : {};
      keep.write(now);
    },
  };
}

type SignIn = { url: string; keep: OAuthKeep; browse(url: string): unknown; signal: AbortSignal; timeout?: number };

/** Signs in through the browser: OAuth with PKCE, answered on a port of this machine that exists meanwhile only. */
export async function signInMcp({ url, keep, browse, signal, timeout = 300_000 }: SignIn): Promise<void> {
  if (!isSafeAddress(new URL(url))) throw new Error("signing in needs an https address");
  const state = randomBytes(24).toString("base64url");
  let answer!: (value: { code: string; iss?: string }) => void;
  let fail!: (error: Error) => void;
  const answered = new Promise<{ code: string; iss?: string }>((resolve, reject) => ([answer, fail] = [resolve, reject]));
  answered.catch(() => {});

  const listener = createServer((request, response) => {
    const asked = new URL(request.url!, "http://127.0.0.1");
    const ours = request.method === "GET" && asked.pathname === "/callback" && asked.searchParams.get("state") === state;
    response.writeHead(ours ? 200 : 400, { "content-type": "text/plain" });
    response.end(ours ? "You can close this window and go back to Tandem." : "Tandem did not ask for this.");
    if (!ours) return;
    const code = asked.searchParams.get("code");
    const iss = asked.searchParams.get("iss");
    if (code) answer({ code, ...(iss === null ? {} : { iss }) });
    else fail(new Error("the sign-in was refused"));
  });
  const stop = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  stop.throwIfAborted();
  stop.addEventListener("abort", () => fail(new Error("the browser did not answer in time, or the sign-in was cancelled")), { once: true });
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const redirect = `http://127.0.0.1:${(listener.address() as { port: number }).port}/callback`;

  // shortcut: registers anew at every sign-in, as the port changes; keep one when a server limits registrations.
  const pending: OAuthSaved = {};
  let verifier = "";
  const provider: OAuthClientProvider = {
    sdkLogger: {},
    redirectUrl: redirect,
    clientMetadata: metadata(redirect),
    state: () => state,
    clientInformation: () => pending.client,
    saveClientInformation: (client) => void (pending.client = client),
    tokens: () => pending.tokens,
    saveTokens: (tokens) => keep.write({ ...pending, tokens }),
    async redirectToAuthorization(page) {
      // The address is the server's choice; anything else here could start a program.
      if (!isSafeAddress(page)) throw new Error("its sign-in page is not an https address");
      await browse(page.href);
    },
    saveCodeVerifier: (value) => void (verifier = value),
    codeVerifier: () => verifier,
  };
  // A server that never answers must not keep the sign-in open either.
  const fetchFn = (address: string | URL, init?: RequestInit) => safeFetch(address, { ...init, signal: stop });
  try {
    await auth(provider, { serverUrl: url, fetchFn });
    const { code, iss } = await answered;
    await auth(provider, { serverUrl: url, fetchFn, authorizationCode: code, ...(iss === undefined ? {} : { iss }) });
  } finally {
    listener.close();
    listener.closeAllConnections();
  }
}
