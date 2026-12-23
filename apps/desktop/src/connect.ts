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

/** What the menu bar's panel asks the main window to show, or to send. */
export type Inbound = { projectId: string | null; sessionId?: string; threadId?: string | null; ask?: string };

/** The menu bar item and its panel. */
export type MenuShell = {
  /** The words beside the mark, or null to take the item out of the menu bar. */
  tray(text: string | null): Promise<unknown>;
  /** Brings the main window up on this. */
  open(target: Inbound): Promise<unknown>;
  listen(heard: (target: Inbound) => void): () => void;
  resize(height: number): Promise<unknown>;
  hide(): Promise<unknown>;
  /** Whether ⌥Space opens the panel: another app may hold the keys. */
  shortcut(): Promise<boolean>;
  /** Puts the notch up at this size. Null when it cannot be seen there; otherwise the height the camera takes. */
  notchShow(width: number, height: number): Promise<unknown>;
  notchHide(): Promise<unknown>;
  /** A click landed somewhere else. */
  tucked(heard: () => void): () => void;
};

type Listen = (event: string, heard: (event: { payload: unknown }) => void) => Promise<() => void>;

export function menuShellFor(invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>, listen: Listen): MenuShell {
  const on = (event: string, heard: (payload: unknown) => void) => {
    const stopping = listen(event, ({ payload }) => heard(payload));
    return () => void stopping.then((stop) => stop());
  };
  return {
    tray: (text) => invoke("menubar_tray", { text }),
    open: (target) => invoke("menubar_open", { target }),
    listen: (heard) => on("menubar-open", (payload) => heard(payload as Inbound)),
    resize: (height) => invoke("menubar_resize", { height }),
    hide: () => invoke("menubar_hide"),
    shortcut: async () => (await invoke("menubar_shortcut")) as boolean,
    notchShow: (width, height) => invoke("notch_show", { width, height }),
    notchHide: () => invoke("notch_hide"),
    tucked: (heard) => on("notch-tuck", heard),
  };
}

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
