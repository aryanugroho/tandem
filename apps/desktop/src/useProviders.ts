import type { ProviderCheck, ProviderInfo } from "@tandem/core";
import { useCallback, useEffect, useState } from "react";
import type { Client } from "./api.ts";

/** `check` is null while the provider is being asked, and for one with nothing to ask with. */
export type ProviderRow = ProviderInfo & { check: ProviderCheck | null };

export const usable = (provider: ProviderInfo) => provider.key !== null || provider.local;

/** Every provider, then what each one says about its key and models. */
export function useProviders(client: Client, onError: (cause: unknown) => void, withVoice = false) {
  const [rows, setRows] = useState<ProviderRow[]>([]);
  const load = useCallback(async () => {
    try {
      // A provider of speech is never a place to choose a chat model from.
      const list = (await client.providers()).filter((provider) => withVoice || !provider.voice);
      setRows(list.map((provider) => ({ ...provider, check: null })));
      await Promise.all(
        list.filter(usable).map(async (provider) => {
          const check = await client.checkProvider(provider.id);
          setRows((known) => known.map((row) => (row.id === provider.id ? { ...row, check } : row)));
        }),
      );
    } catch (error) {
      onError(error);
    }
  }, [client, onError, withVoice]);
  useEffect(() => void load(), [load]);
  return [rows, load] as const;
}

export type AgentModels = Record<string, { models: { id: string; name: string }[]; error?: string }>;

/** What each of these agents (ids joined by commas) says it can run, asked of the agent itself. */
export function useAgentModels(client: Client, ids: string, onError: (cause: unknown) => void) {
  const [found, setFound] = useState<AgentModels>({});
  useEffect(() => {
    for (const id of ids ? ids.split(",") : []) void client.runtimeModels(id).then((answer) => setFound((now) => ({ ...now, [id]: answer })), onError);
  }, [client, ids, onError]);
  return found;
}
