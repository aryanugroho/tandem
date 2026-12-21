import type { ModelInfo, ProviderCheck } from "@tandem/core";
import { redact } from "@tandem/tools";
import { apiHosts, apiKey, type KeyName, keychainService, type ProviderName, type Run, runFile } from "./models.ts";

// Printable ASCII without spaces, quotes and backslash, which `security -i` would read as syntax.
const keyShape = /^[!#-&(-[\]-~]{8,512}$/;

export function setKey(provider: KeyName, key: string, run: Run = runFile) {
  if (!keyShape.test(key)) throw new Error("that does not look like an API key");
  // On stdin, so the key is never in the process list.
  run("/usr/bin/security", ["-i"], `add-generic-password -U -s ${keychainService} -a ${provider} -w "${key}"\n`);
  if (apiKey(provider, {}, run) !== key) throw new Error("the Keychain did not save the key");
}

export function removeKey(provider: KeyName, run: Run = runFile) {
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

/** Asks ElevenLabs which models can turn text into speech. It costs nothing; the list is what the maker says, not ours. */
export async function listSpeechModels(options: { key: string; fetch?: typeof fetch }): Promise<ModelInfo[]> {
  const { key, fetch: get = fetch } = options;
  try {
    const response = await get(`${apiHosts.elevenlabs}/v1/models`, { headers: { "xi-api-key": key }, redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return [];
    const body = (await response.json().catch(() => [])) as { model_id?: string; name?: string; can_do_text_to_speech?: boolean }[];
    return Array.isArray(body) ? body.flatMap((model) => (model.can_do_text_to_speech && model.model_id && model.name ? [{ id: model.model_id, name: model.name }] : [])) : [];
  } catch {
    return [];
  }
}

/** Asks ElevenLabs which voices this key can use, which is also how the key is tested. It costs nothing. */
export async function listVoices(options: { key: string; fetch?: typeof fetch }): Promise<ProviderCheck> {
  const { key, fetch: get = fetch } = options;
  try {
    // A redirect would send the key to another host.
    const response = await get(`${apiHosts.elevenlabs}/v2/voices?page_size=100`, { headers: { "xi-api-key": key }, redirect: "error", signal: AbortSignal.timeout(10_000) });
    const body = (await response.json().catch(() => ({}))) as { voices?: { voice_id?: string; name?: string }[]; detail?: { message?: string } | string };
    if (!response.ok) {
      const said = String(typeof body.detail === "string" ? body.detail : (body.detail?.message ?? "")).slice(0, 300);
      return { status: response.status === 401 || response.status === 403 ? "rejected" : "unreachable", message: redact(`${response.status} ${said}`.trim(), [key]), models: [] };
    }
    return { status: "ok", models: (body.voices ?? []).flatMap((voice) => (voice.voice_id && voice.name ? [{ id: voice.voice_id, name: voice.name }] : [])) };
  } catch {
    return { status: "unreachable", message: "could not reach it", models: [] };
  }
}
