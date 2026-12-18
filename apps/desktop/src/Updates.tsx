import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

/** A newer version the shell found. Installing downloads it, checks its signature and replaces the app. */
export type Found = { version: string; install(): Promise<void> };
/** The shell does the checking: it knows where releases live and holds the key that signed them. */
export type Updater = { check(): Promise<Found | null>; relaunch(): Promise<void> };
/** Fits the shell's updater and process plugins to what the window needs. */
export const updaterFor = (
  check: () => Promise<{ version: string; downloadAndInstall(): Promise<void> } | null>,
  relaunch: () => Promise<void>,
): Updater => ({
  check: async () => {
    const update = await check();
    return update && { version: update.version, install: () => update.downloadAndInstall() };
  },
  relaunch,
});
export type UpdateMode = "auto" | "ask" | "never";

const modeKey = "tandem.updates";
const checkedKey = "tandem.updates.checked";
const day = 86_400_000;
// A time in the future (a changed clock, a hand-edited value) must not switch checking off.
const due = () => {
  const last = Number(localStorage.getItem(checkedKey) ?? 0);
  return !(last <= Date.now() && Date.now() - last < day);
};

export const updateMode = (): UpdateMode => {
  const value = localStorage.getItem(modeKey);
  return value === "ask" || value === "never" ? value : "auto";
};

type Status = "idle" | "checking" | "current" | "available" | "installing" | "ready" | "failed";
type Context = {
  status: Status;
  version: string;
  error: string;
  mode: UpdateMode;
  setMode(mode: UpdateMode): void;
  check(): void;
  install(): void;
  restart(): void;
};

const Updates = createContext<Context | null>(null);

/** Null where there is no shell to update the app (a browser, a test). */
export const useUpdates = () => useContext(Updates);

export function UpdatesProvider({ updater, children }: { updater: Updater; children: ReactNode }) {
  const [mode, setModeState] = useState(updateMode);
  const [status, setStatus] = useState<Status>("idle");
  const [version, setVersion] = useState("");
  const [error, setError] = useState("");
  const [later, setLater] = useState(false);
  const found = useRef<Found | null>(null);

  const fail = (what: string) => (cause: unknown) => {
    setError(`Could not ${what}: ${cause instanceof Error ? cause.message : String(cause)}`);
    setStatus("failed");
  };
  const install = useCallback(() => {
    setStatus("installing");
    found.current!.install().then(() => setStatus("ready"), fail("install"));
  }, []);
  // A check the user did not ask for stays quiet when it fails: being offline is not news.
  const check = useCallback(
    (asked: boolean, auto: boolean) => {
      setStatus("checking");
      setLater(false);
      updater.check().then(
        (next) => {
          // Stamped only when the answer came: being offline now must not skip tomorrow's check too.
          localStorage.setItem(checkedKey, String(Date.now()));
          found.current = next;
          if (!next) return setStatus("current");
          setVersion(next.version);
          setStatus("available");
          if (auto) install();
        },
        (cause) => (asked ? fail("check")(cause) : setStatus("idle")),
      );
    },
    [updater, install],
  );

  // At start and then every hour the window stays open, but a check only when a day has passed, and never when the user chose Never.
  // A failed try is not repeated before the next hour: the effect runs once, and reads the latest state from a ref.
  const now = useRef({ mode, busy: false });
  now.current = { mode, busy: status === "checking" || status === "installing" || status === "ready" };
  useEffect(() => {
    const maybe = () => now.current.mode !== "never" && !now.current.busy && due() && check(false, now.current.mode === "auto");
    maybe();
    const timer = setInterval(maybe, 3_600_000);
    return () => clearInterval(timer);
  }, [check]);

  const value = useMemo<Context>(
    () => ({
      status,
      version,
      error,
      mode,
      setMode(next) {
        localStorage.setItem(modeKey, next);
        setModeState(next);
      },
      check: () => check(true, false),
      install,
      restart: () => void updater.relaunch().catch(fail("restart")),
    }),
    [status, version, error, mode, check, install, updater],
  );

  const button = "h-[24px] rounded-radius-md border border-line px-space-3";
  return (
    <Updates.Provider value={value}>
      {children}
      {!later && (status === "available" || status === "installing" || status === "ready") && (
        <div role="status" className="fixed bottom-space-4 right-space-4 z-50 flex items-center gap-space-3 rounded-radius-ml border border-line bg-surface px-space-4 py-space-3 shadow-sm">
          <span>
            {status === "available" && `Tandem ${version} is available`}
            {status === "installing" && `Installing Tandem ${version}…`}
            {status === "ready" && `Tandem ${version} is ready. Restart to use it.`}
          </span>
          {status === "available" && (
            <button type="button" className={button} onClick={install}>
              Install
            </button>
          )}
          {status === "ready" && (
            <button type="button" className={button} onClick={value.restart}>
              Restart
            </button>
          )}
          {status !== "installing" && (
            <button type="button" className={`${button} text-ink-2`} onClick={() => setLater(true)}>
              Later
            </button>
          )}
        </div>
      )}
    </Updates.Provider>
  );
}
