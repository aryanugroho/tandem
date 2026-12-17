import type { Connection } from "./api.ts";

declare global {
  interface Window {
    /** Set by tests that run the UI in a plain browser. */
    __TANDEM__?: Connection;
  }
}

/** Asks the desktop shell where its daemon listens and with which token. */
export async function connection(invoke: (command: string) => Promise<Connection>): Promise<Connection> {
  return window.__TANDEM__ ?? (await invoke("daemon_info"));
}
