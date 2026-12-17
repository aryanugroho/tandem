import type { ProviderCheck, ProviderInfo } from "@tandem/core";
import { useCallback, useEffect, useState } from "react";
import type { Client } from "./api.ts";

/** `check` is null while the provider is being asked, and for one with nothing to ask with. */
export type ProviderRow = ProviderInfo & { check: ProviderCheck | null };

export const usable = (provider: ProviderInfo) => provider.key !== null || provider.local;

/** Every provider, then what each one says about its key and models. */
export function useProviders(client: Client, onError: (cause: unknown) => void) {
  const [rows, setRows] = useState<ProviderRow[]>([]);
  const load = useCallback(async () => {
    try {
      const list = await client.providers();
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
  }, [client, onError]);
  useEffect(() => void load(), [load]);
  return [rows, load] as const;
}
