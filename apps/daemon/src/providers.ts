import type { ProviderCheck, ProviderInfo } from "@tandem/core";
import { apiKey, envKey, type KeyName, listModels, listSpeechModels, listVoices, maskKey, providerNames, removeKey, type Run, setKey, voiceProviders } from "@tandem/providers";

/** Ollama. */
// shortcut: one local server, chosen by TANDEM_BASE_URL; make it a setting when someone runs another.
export const localURL = "http://localhost:11434/v1";
const names: Record<KeyName, string> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", "openai-compatible": "Ollama", elevenlabs: "ElevenLabs" };

export type ProviderOptions = { env: NodeJS.ProcessEnv; run: Run; baseURL: string; fetch: typeof globalThis.fetch };

/** Keys and their state. A key goes in and is used here; only a masked form comes out. */
export function createProviderService({ env, run, baseURL, fetch }: ProviderOptions) {
  const key = (provider: KeyName) => apiKey(provider, env, run);
  const list = (): ProviderInfo[] =>
    [...providerNames, ...voiceProviders].map((id) => {
      const found = key(id);
      const fromEnv = found !== undefined && env[envKey(id)] === found;
      return { id, name: names[id], local: id === "openai-compatible", key: found ? maskKey(found) : null, fromEnv, ...(id === "elevenlabs" ? { voice: true as const } : {}) };
    });
  const check = async (provider: KeyName): Promise<ProviderCheck> => {
    const found = key(provider);
    if (!found && provider !== "openai-compatible") return { status: "unreachable", message: "no key yet", models: [] };
    // For a voice provider the "models" are its voices.
    if (provider === "elevenlabs") return listVoices({ key: found!, fetch });
    return listModels(provider, { baseURL, ...(found ? { key: found } : {}), fetch });
  };
  /** The models ElevenLabs offers for speech; none without a key. */
  const speech = async () => {
    const found = key("elevenlabs");
    return found ? listSpeechModels({ key: found, fetch }) : [];
  };
  return {
    key,
    list,
    check,
    speech,
    save: (provider: KeyName, value: string) => setKey(provider, value, run),
    remove: (provider: KeyName) => removeKey(provider, run),
  };
}
export type ProviderService = ReturnType<typeof createProviderService>;
