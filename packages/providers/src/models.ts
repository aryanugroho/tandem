import { execFileSync } from "node:child_process";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { ModelProvider } from "@tandem/core";
import { aiSdkProvider } from "./ai-sdk.ts";

export const providerNames = ["anthropic", "openai", "google", "openai-compatible"] as const;
export type ProviderName = (typeof providerNames)[number];
/** Providers of voice, not of chat: they hold a key but never appear as a model. */
export const voiceProviders = ["elevenlabs"] as const;
export type KeyName = ProviderName | (typeof voiceProviders)[number];
export const keychainService = "dev.tandem.app";

// Always passed to the SDKs: they otherwise read *_BASE_URL from the environment and send the key there.
export const apiHosts = {
  anthropic: "https://api.anthropic.com/v1",
  openai: "https://api.openai.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
  elevenlabs: "https://api.elevenlabs.io",
} as const;

/** US dollars per million input and output tokens. Anthropic's list prices as of 2026-11-03. */
export type Price = (inputTokens: number) => [input: number, output: number];
const flat = (input: number, output: number): Price => () => [input, output];
export const anthropicPrices: Record<string, Price> = {
  "claude-fable-5-2": flat(8, 40),
  "claude-opus-5-5": flat(4, 20),
  "claude-sonnet-5-5": flat(2, 10),
  // Longer prompts cost more.
  "claude-haiku-5-5": (inputTokens) => (inputTokens > 100_000 ? [0.5, 2.5] : [0.1, 0.5]),
};

export type Run = (file: string, args: string[], input?: string) => string;
export const runFile: Run = (file, args, input = "") => execFileSync(file, args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "ignore"] });
export const envKey = (provider: KeyName) => `${provider.toUpperCase().replace("-", "_")}_API_KEY`;

/** "provider:model-id", as saved and as sent with a message. */
export function isModelSpec(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const separator = value.indexOf(":");
  return providerNames.includes(value.slice(0, separator) as ProviderName) && /^(?!.*\.\.)[\w.:/-]{1,200}$/.test(value.slice(separator + 1));
}

/** Keys live in the macOS Keychain. An environment variable is accepted for development. */
export function apiKey(provider: KeyName, env: NodeJS.ProcessEnv = process.env, run: Run = runFile) {
  const fromEnv = env[envKey(provider)];
  if (fromEnv) return fromEnv;
  try {
    return run("/usr/bin/security", ["find-generic-password", "-s", keychainService, "-a", provider, "-w"]).trim();
  } catch {
    return undefined;
  }
}

/** Builds a provider from "name:model-id". Model ids are configuration, not code. */
export function resolveModel(
  spec: string,
  options: { key?: (provider: ProviderName) => string | undefined; baseURL?: string; fetch?: typeof fetch } = {},
): ModelProvider {
  const separator = spec.indexOf(":");
  const name = spec.slice(0, separator) as ProviderName;
  const model = spec.slice(separator + 1);
  if (separator < 0 || !providerNames.includes(name) || !model) {
    throw new Error(`model must look like provider:id, with provider one of ${providerNames.join(", ")}`);
  }
  const key = (options.key ?? apiKey)(name);
  const known = key ? [key] : [];
  // Following a redirect would carry the key header to another host.
  const send: typeof fetch = (input, init) => (options.fetch ?? fetch)(input, { ...init, redirect: "error" });
  const custom = { fetch: send };
  if (name === "openai-compatible") {
    // A local server such as Ollama needs a URL and usually no key.
    if (!options.baseURL) throw new Error("openai-compatible needs a base URL");
    const settings = { name, baseURL: options.baseURL, ...custom, ...(key ? { apiKey: key } : {}) };
    return aiSdkProvider(createOpenAICompatible(settings)(model), known);
  }
  if (!key) throw new Error(`no API key for ${name}. Run: tandem key set ${name}`);
  const settings = { apiKey: key, baseURL: apiHosts[name], ...custom };
  if (name === "anthropic") return aiSdkProvider(createAnthropic(settings)(model), known, anthropicPrices[model]);
  if (name === "openai") return aiSdkProvider(createOpenAI(settings)(model), known);
  return aiSdkProvider(createGoogle(settings)(model), known);
}
