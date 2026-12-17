import { execFileSync } from "node:child_process";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { ModelProvider } from "@tandem/core";
import { aiSdkProvider } from "./ai-sdk.ts";

export const providerNames = ["anthropic", "openai", "google", "openai-compatible"] as const;
export type ProviderName = (typeof providerNames)[number];
export const keychainService = "dev.tandem.app";

type Run = (file: string, args: string[]) => string;
const runSecurity: Run = (file, args) => execFileSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/** Keys live in the macOS Keychain. An environment variable is accepted for development. */
export function apiKey(provider: ProviderName, env: NodeJS.ProcessEnv = process.env, run: Run = runSecurity) {
  const fromEnv = env[`${provider.toUpperCase().replace("-", "_")}_API_KEY`];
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
  options: { key?: (provider: ProviderName) => string | undefined; baseURL?: string } = {},
): ModelProvider {
  const separator = spec.indexOf(":");
  const name = spec.slice(0, separator) as ProviderName;
  const model = spec.slice(separator + 1);
  if (separator < 0 || !providerNames.includes(name) || !model) {
    throw new Error(`model must look like provider:id, with provider one of ${providerNames.join(", ")}`);
  }
  const key = (options.key ?? apiKey)(name);
  if (name === "openai-compatible") {
    // A local server such as Ollama needs a URL and usually no key.
    if (!options.baseURL) throw new Error("openai-compatible needs a base URL");
    return aiSdkProvider(
      createOpenAICompatible({ name, baseURL: options.baseURL, ...(key ? { apiKey: key } : {}) })(model),
    );
  }
  if (!key) throw new Error(`no API key for ${name}. Run: tandem key set ${name}`);
  const settings = { apiKey: key };
  if (name === "anthropic") return aiSdkProvider(createAnthropic(settings)(model));
  if (name === "openai") return aiSdkProvider(createOpenAI(settings)(model));
  return aiSdkProvider(createGoogle(settings)(model));
}
