import type { ProviderCheck, ProviderInfo } from "@tandem/core";
import { apiKey, envKey, listModels, maskKey, type ProviderName, providerNames, removeKey, type Run, setKey } from "@tandem/providers";

/** Ollama. */
// shortcut: one local server, chosen by TANDEM_BASE_URL; make it a setting when someone runs another.
export const localURL = "http://localhost:11434/v1";
const names: Record<ProviderName, string> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", "openai-compatible": "Ollama" };

export type ProviderOptions = { env: NodeJS.ProcessEnv; run: Run; baseURL: string; fetch: typeof globalThis.fetch };

/** Keys and their state. A key goes in and is used here; only a masked form comes out. */
export function createProviderService({ env, run, baseURL, fetch }: ProviderOptions) {
  const key = (provider: ProviderName) => apiKey(provider, env, run);
  const list = (): ProviderInfo[] =>
    providerNames.map((id) => {
      const found = key(id);
      const fromEnv = found !== undefined && env[envKey(id)] === found;
      return { id, name: names[id], local: id === "openai-compatible", key: found ? maskKey(found) : null, fromEnv };
    });
  const check = async (provider: ProviderName): Promise<ProviderCheck> => {
    const found = key(provider);
    if (!found && provider !== "openai-compatible") return { status: "unreachable", message: "no key yet", models: [] };
    return listModels(provider, { baseURL, ...(found ? { key: found } : {}), fetch });
  };
  return {
    key,
    list,
    check,
    save: (provider: ProviderName, value: string) => setKey(provider, value, run),
    remove: (provider: ProviderName) => removeKey(provider, run),
  };
}
export type ProviderService = ReturnType<typeof createProviderService>;
