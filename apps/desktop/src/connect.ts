import type { Connection } from "./api.ts";

declare global {
  interface Window {
    /** Set by tests that run the UI in a plain browser. */
    __TANDEM__?: Connection;
  }
}

type Invoke = (command: string) => Promise<unknown>;

/** Asks the desktop shell where its daemon listens and with which token. */
export async function connection(invoke: Invoke): Promise<Connection> {
  return window.__TANDEM__ ?? ((await invoke("daemon_info")) as Connection);
}

/** What the desktop shell can do about its daemon. */
export type Shell = {
  /** Asks again where the daemon is, which starts one when it is gone. */
  reconnect(): Promise<void>;
  restart(): Promise<void>;
  /** Whether it is still running, though it may not be answering. */
  alive(): Promise<boolean>;
  log(): Promise<string>;
  openLog(): Promise<unknown>;
};

/** `daemon` is the address the client reads, so a new one is written into it. */
export function shellFor(invoke: Invoke, daemon: Partial<Connection>): Shell {
  return {
    reconnect: async () => void Object.assign(daemon, await connection(invoke)),
    restart: async () => void Object.assign(daemon, await invoke("daemon_restart")),
    alive: async () => (await invoke("daemon_alive")) as boolean,
    log: async () => (await invoke("daemon_log")) as string,
    openLog: () => invoke("daemon_open_log"),
  };
}
