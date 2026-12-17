import type { ProviderCheck } from "@tandem/core";
import { redact } from "@tandem/tools";
import { apiHosts, apiKey, keychainService, type ProviderName, type Run, runFile } from "./models.ts";

// Printable ASCII without spaces, quotes and backslash, which `security -i` would read as syntax.
const keyShape = /^[!#-&(-[\]-~]{8,512}$/;

export function setKey(provider: ProviderName, key: string, run: Run = runFile) {
  if (!keyShape.test(key)) throw new Error("that does not look like an API key");
  // On stdin, so the key is never in the process list.
  run("/usr/bin/security", ["-i"], `add-generic-password -U -s ${keychainService} -a ${provider} -w "${key}"\n`);
  if (apiKey(provider, {}, run) !== key) throw new Error("the Keychain did not save the key");
}

export function removeKey(provider: ProviderName, run: Run = runFile) {
  run("/usr/bin/security", ["delete-generic-password", "-s", keychainService, "-a", provider]);
}

export const maskKey = (key: string) => (key.length > 16 ? `${key.slice(0, 7)}…${key.slice(-4)}` : "…");

// Providers also list models that cannot hold a conversation.
const chatModels: Partial<Record<ProviderName, RegExp>> = {
  openai: /^(gpt-|o\d)(?!.*(audio|realtime|tts|transcribe|image|search))/,
  google: /^gemini-(?!.*(embedding|tts|image|audio))/,
};

type Listed = { id?: string; name?: string; display_name?: string; displayName?: string };
type Reply = { data?: Listed[]; models?: Listed[]; error?: { message?: string } };

/** Asks the provider which models this key can use, which is also how a key is tested. It costs nothing. */
export async function listModels(
  provider: ProviderName,
  options: { key?: string; baseURL?: string; fetch?: typeof fetch } = {},
): Promise<ProviderCheck> {
  const { key, baseURL, fetch: get = fetch } = options;
  const bearer: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
  const requests: Record<ProviderName, [string, Record<string, string>]> = {
    anthropic: [`${apiHosts.anthropic}/models?limit=100`, { "x-api-key": key ?? "", "anthropic-version": "2023-06-01" }],
    openai: [`${apiHosts.openai}/models`, bearer],
    google: [`${apiHosts.google}/models?pageSize=200`, { "x-goog-api-key": key ?? "" }],
    "openai-compatible": [`${baseURL}/models`, bearer],
  };
  const [url, headers] = requests[provider];
  try {
    // A redirect would send the key to another host.
    const response = await get(url, { headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
    const body = (await response.json().catch(() => ({}))) as Reply;
    if (!response.ok) {
      const said = String(body.error?.message ?? "").slice(0, 300);
      const badKey = response.status === 401 || response.status === 403 || (response.status === 400 && /api key/i.test(said));
      const status = badKey ? "rejected" : response.status === 402 ? "no-credit" : "unreachable";
      return { status, message: redact(`${response.status} ${said}`.trim(), key ? [key] : []), models: [] };
    }
    const models = (body.data ?? body.models ?? []).flatMap((row) => {
      const id = String(row.id ?? row.name ?? "").replace(/^models\//, "");
      if (!id || chatModels[provider]?.test(id) === false) return [];
      return [{ id, name: String(row.display_name ?? row.displayName ?? id) }];
    });
    return { status: "ok", models };
  } catch {
    return { status: "unreachable", message: "could not reach it", models: [] };
  }
}
