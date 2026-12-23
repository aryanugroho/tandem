import type { ProviderCheck } from "@tandem/core";
import { Cpu, Eye, EyeOff, KeyRound, LoaderCircle, Server, X } from "@wonderblok/icons/react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AddAgent } from "./AddAgent.tsx";
import type { Client, RuntimeAccount, RuntimeChoice } from "./api.ts";
import { BrandMark, Modal } from "./parts.tsx";
import { type ProviderRow, usable, useProviders } from "./useProviders.ts";

const row = "flex min-h-[58px] items-center gap-space-3 px-space-3 py-space-2 [&+&]:border-t [&+&]:border-line";
const button = "h-[28px] shrink-0 rounded-radius-md border border-line px-space-3 text-ui-small";
const chip = "shrink-0 rounded-radius-full px-space-2 text-ui-label";

export function ProviderMark({ id }: { id: string }) {
  return id === "openai-compatible" ? <Server size={12} className="shrink-0 text-ink-2" aria-hidden="true" /> : <BrandMark model={`${id}:`} />;
}

function about(provider: ProviderRow) {
  if (provider.local) return "Local · on this Mac";
  if (!provider.key) return "No key yet";
  return `API key ${provider.key}${provider.fromEnv ? " · from the environment" : ""}`;
}

function Status({ provider }: { provider: ProviderRow }) {
  if (!usable(provider)) return <span className="shrink-0 text-ui-meta text-ink-2">Not set up</span>;
  if (!provider.check) return <span className="shrink-0 text-ui-meta text-ink-2">Checking…</span>;
  const { status } = provider.check;
  if (status === "ok") return <span className={`${chip} bg-ok-bg text-ok`}>{provider.local ? "Running" : "Connected"}</span>;
  if (status === "rejected") return <span className={`${chip} bg-danger-bg text-danger`}>Key rejected</span>;
  if (status === "no-credit") return <span className={`${chip} bg-warn-bg text-warn-ink`}>Out of credit</span>;
  return <span className={`${chip} bg-warn-bg text-warn-ink`}>{provider.local ? "Not running" : "Not reachable"}</span>;
}

type SheetProps = { client: Client; provider: ProviderRow; onDone(): void; onClose(): void };

/** The key is typed here, sent once and never read back. */
export function KeySheet({ client, provider, onDone, onClose }: SheetProps) {
  const [key, setKey] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ProviderCheck | null>(provider.check);
  const [failed, setFailed] = useState("");
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailed("");
    try {
      await work();
    } catch (error) {
      setFailed(String((error as Error).message));
    } finally {
      setBusy(false);
    }
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      const check = await client.saveKey(provider.id, key);
      setKey("");
      setResult(check);
      onDone();
      if (check.status === "ok") onClose();
    });
  };
  const remove = () =>
    act(async () => {
      await client.removeKey(provider.id);
      onDone();
      onClose();
    });
  const problem = failed || (result && result.status !== "ok" ? `${provider.name} said ${result.message ?? result.status}` : "");
  return (
    <Modal onClose={onClose} onKeyDown={(event) => event.key === "Escape" && onClose()}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={`${provider.name} API key`}
        onSubmit={save}
        className="flex w-[480px] flex-col gap-space-3 rounded-radius-ml bg-surface p-space-5 shadow-xl"
      >
        <div className="flex items-start gap-space-3">
          <span className="flex size-[32px] shrink-0 items-center justify-center rounded-radius-md bg-accent-bg">
            <KeyRound size={16} className="text-accent" aria-hidden="true" />
          </span>
          <div className="flex flex-col">
            <h2 className="text-ui-strong">{provider.name} API key</h2>
            <p className="text-ui-meta text-ink-2">Used for the {provider.name} models you pick.</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="ml-auto">
            <X size={16} />
          </button>
        </div>
        <label className="flex flex-col gap-space-1 text-ui-label text-ink-2">
          Key
          <span className="flex items-center gap-space-2 rounded-radius-md border border-line px-space-2">
            <input
              autoFocus
              type={shown ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              value={key}
              placeholder={provider.key ?? "Paste the key"}
              onChange={(event) => setKey(event.target.value)}
              className="h-[30px] min-w-0 flex-1 bg-transparent font-mono text-ink outline-none"
            />
            <button type="button" aria-label={shown ? "Hide the key" : "Show the key"} onClick={() => setShown(!shown)}>
              {shown ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </span>
        </label>
        {problem && (
          <p role="alert" className="selectable rounded-radius-md bg-danger-bg p-space-3 text-ui-small break-words text-danger">
            {problem}
          </p>
        )}
        <p className="flex items-center gap-space-2 text-ui-meta text-ink-2">
          <KeyRound size={12} aria-hidden="true" />
          Stored in the macOS Keychain. Removing it here removes it there.
        </p>
        <div className="flex items-center gap-space-2">
          {provider.key && !provider.fromEnv && (
            <button type="button" disabled={busy} onClick={() => void remove()} className={`${button} text-danger`}>
              Remove key
            </button>
          )}
          <button type="button" onClick={onClose} className="ml-auto h-[28px] px-space-3 text-ui-small">
            Cancel
          </button>
          <button type="submit" disabled={busy || key.trim() === ""} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-small text-on-primary disabled:opacity-40">
            Save and test
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Providers({ client, onError }: { client: Client; onError(cause: unknown): void }) {
  const [providers, reload] = useProviders(client, onError, true);
  const [runtimes, setRuntimes] = useState<RuntimeChoice[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** The agent the user is about to install or update, and what the last install said. */
  const [asked, setAsked] = useState<{ id: string; update: boolean } | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [told, setTold] = useState<{ id: string; ok: boolean; message: string } | null>(null);
  const [updates, setUpdates] = useState<Record<string, boolean>>({});
  /** What the last Sign in or Refresh quota said, for one agent. */
  const [said, setSaid] = useState<{ id: string; text: string } | null>(null);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const refresh = (runtime: RuntimeChoice) => {
    setSaid(null);
    setRefreshing(runtime.id);
    client.refreshQuota(runtime.id).then(
      ({ error }) => {
        setRefreshing(null);
        setSaid({ id: runtime.id, text: error ? `${runtime.name} could not say its quota: ${error}` : `${runtime.name}: quota updated.` });
      },
      (cause: unknown) => {
        setRefreshing(null);
        onError(cause);
      },
    );
  };
  /** Who each installed agent is signed in as, asked of the agent itself. */
  const [accounts, setAccounts] = useState<Record<string, RuntimeAccount>>({});
  const ownRuntimes = runtimes.filter((runtime) => runtime.installed && !runtime.added);
  const asking = useRef(new Set<string>());
  // One question at a time for each agent, unless the user just changed it; one that failed still shows Sign in.
  const readAccount = useCallback(
    (id: string, force = false) => {
      if (asking.current.has(id) && !force) return;
      asking.current.add(id);
      void client
        .runtimeAccount(id)
        .then(
          (account) => setAccounts((all) => ({ ...all, [id]: account })),
          (cause: unknown) => {
            setAccounts((all) => ({ ...all, [id]: { signedIn: false, error: String(cause) } }));
            onError(cause);
          },
        )
        .finally(() => asking.current.delete(id));
    },
    [client, onError],
  );
  useEffect(() => ownRuntimes.forEach((runtime) => readAccount(runtime.id)), [runtimes, readAccount]);
  // Back from Terminal after signing in: ask again for each that is not signed in yet.
  useEffect(() => {
    const again = () => ownRuntimes.filter((runtime) => accounts[runtime.id]?.signedIn !== true).forEach((runtime) => readAccount(runtime.id));
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [runtimes, accounts, readAccount]);
  // A browser sign-in finishes by itself in the daemon: ask until it has.
  useEffect(() => {
    const waiting = ownRuntimes.filter((runtime) => accounts[runtime.id]?.waiting);
    if (!waiting.length) return;
    const timer = setTimeout(() => waiting.forEach((runtime) => readAccount(runtime.id, true)), 2000);
    return () => clearTimeout(timer);
  }, [accounts, readAccount]);
  const disconnect = (runtime: RuntimeChoice) => {
    setSaid(null);
    client.signOutRuntime(runtime.id).then(({ error }) => {
      if (error) setSaid({ id: runtime.id, text: `${runtime.name} could not sign out: ${error}` });
      readAccount(runtime.id, true);
    }, onError);
  };
  const readRuntimes = useCallback(() => {
    void client.runtimes().then(setRuntimes, onError);
    void client.runtimeUpdates().then(setUpdates, onError);
  }, [client, onError]);
  useEffect(readRuntimes, [readRuntimes]);
  const edited = providers.find((provider) => provider.id === editing);
  // The user said yes on the line above the button; the daemon runs only that agent's own npm line.
  const install = (runtime: RuntimeChoice, update: boolean) => {
    setAsked(null);
    setTold(null);
    setInstalling(runtime.id);
    client.installRuntime(runtime.id, update).then(
      (result) => {
        setTold({ id: runtime.id, ...result });
        setInstalling(null);
        readRuntimes();
      },
      (cause: unknown) => {
        setInstalling(null);
        onError(cause);
      },
    );
  };
  return (
    <div className="flex flex-col gap-space-5">
      <section className="flex flex-col gap-space-2">
        <h3 className="text-ui-label text-ink-2">Providers</h3>
        <ul className="flex flex-col rounded-radius-ml border border-line bg-surface">
          {providers.map((provider) => (
            <li key={provider.id} className={row}>
              <span className="flex size-[32px] shrink-0 items-center justify-center rounded-radius-md bg-bg">
                <ProviderMark id={provider.id} />
              </span>
              <div className="mr-auto flex min-w-0 flex-col">
                <span className="text-ui-strong">{provider.name}</span>
                <span className="truncate text-ui-meta text-ink-2">{about(provider)}</span>
              </div>
              <Status provider={provider} />
              {!provider.local && (
                <button type="button" aria-label={`${provider.key ? "Manage" : "Add key for"} ${provider.name}`} onClick={() => setEditing(provider.id)} className={button}>
                  {!provider.key ? "Add key" : provider.check?.status === "rejected" ? "Update key" : "Manage"}
                </button>
              )}
            </li>
          ))}
        </ul>
        <p className="text-ui-meta text-ink-2">Keys live in the macOS Keychain. Never in your folders, prompts or logs.</p>
      </section>
      <section className="flex flex-col gap-space-2">
        <div className="flex items-center">
          <h3 className="mr-auto text-ui-label text-ink-2">Runtimes</h3>
          <button type="button" onClick={() => setAdding(true)} className="text-ui-small text-accent">
            Add ACP agent
          </button>
        </div>
        <ul className="flex flex-col rounded-radius-ml border border-line bg-surface">
          <li className={row}>
            <Cpu size={14} className="shrink-0 text-ink-2" aria-hidden="true" />
            <div className="mr-auto flex flex-col">
              <span>Native</span>
              <span className="text-ui-meta text-ink-2">Built in. Works with every provider</span>
            </div>
            <span className={`${chip} bg-accent-bg text-accent`}>Default</span>
          </li>
          {runtimes.map((runtime) => {
            const account = accounts[runtime.id];
            // One that signs in through the browser says where that stands under its name.
            const browser = runtime.browserSignIn === true && runtime.installed;
            const standing = !browser || !account ? null : account.signedIn ? "Logged in for Tandem with your Claude subscription" : account.waiting ? "Approve in your browser. Tandem finishes by itself." : account.failed ? null : "Not logged in";
            return (
            <li key={runtime.id} className={`${row} flex-wrap`}>
              <div className="mr-auto flex min-w-0 flex-1 basis-[200px] flex-col">
                <span>{runtime.name}</span>
                {browser && account && !account.signedIn && account.failed ? (
                  <span role="alert" className="selectable text-ui-meta break-words text-danger first-letter:uppercase">{account.failed}</span>
                ) : standing !== null ? (
                  <span className="text-ui-meta text-ink-2">{standing}</span>
                ) : (
                  <span className="selectable text-ui-meta break-all text-ink-2">
                    {runtime.added ? `${runtime.added.line} · ` : ""}
                    {runtime.installed ? "Through ACP" : `Not installed. ${runtime.install}`}
                    {runtime.added?.missing.length ? ` · not in the Keychain: ${runtime.added.missing.join(", ")}` : ""}
                  </span>
                )}
              </div>
              {browser ? account?.signedIn && <span className={`${chip} bg-ok-bg text-ok`}>Connected</span> : runtime.installed && <span className={`${chip} bg-ok-bg text-ok`}>Installed</span>}
              {runtime.installed && !runtime.added && (
                <>
                  {accounts[runtime.id]?.signedIn ? (
                    <>
                      {!browser && <span className="text-ui-meta text-ink-2">{accounts[runtime.id]!.email ? `Logged in as ${accounts[runtime.id]!.email}` : "Logged in"}</span>}
                      <button type="button" aria-label={`Disconnect ${runtime.name}`} title={runtime.browserSignIn ? "Removes the token Tandem keeps for it. Sign in again any time." : "Signs it out with its own command (Antigravity signs out on this whole Mac). Sign in again any time."} onClick={() => disconnect(runtime)} className={button}>
                        Disconnect
                      </button>
                    </>
                  ) : accounts[runtime.id]?.waiting ? (
                    <>
                      <span role="status" className="flex items-center gap-space-1 text-ui-meta text-ink-2">
                        <LoaderCircle size={14} className="animate-spin text-accent" aria-hidden="true" />
                        Waiting for your browser…
                      </span>
                      <button type="button" aria-label={`Cancel signing in ${runtime.name}`} onClick={() => void client.cancelSignIn(runtime.id).then(() => readAccount(runtime.id, true), onError)} className={button}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    accounts[runtime.id] && (
                      <>
                        {accounts[runtime.id]!.failed && <span className={`${chip} bg-danger-bg text-danger`}>Not logged in</span>}
                        <button
                          type="button"
                          aria-label={`Sign in ${runtime.name}`}
                          title={accounts[runtime.id]!.error ? `It could not be checked: ${accounts[runtime.id]!.error}` : runtime.browserSignIn ? "Opens your browser to approve it, for Tandem only" : "Opens Terminal and signs it in once, for Tandem only"}
                          onClick={() => {
                            setSaid(null);
                            if (runtime.browserSignIn) return void client.signInRuntime(runtime.id).then(() => readAccount(runtime.id, true), onError);
                            void client.signInRuntime(runtime.id).then(() => setSaid({ id: runtime.id, text: `Terminal is open: finish signing in ${runtime.name} there. This updates when you come back.` }), onError);
                          }}
                          className={button}
                        >
                          {accounts[runtime.id]!.failed ? "Try again" : "Sign in"}
                        </button>
                      </>
                    )
                  )}
                  {(!browser || account?.signedIn) && (
                    <button
                      type="button"
                      disabled={refreshing !== null}
                      aria-label={`Refresh quota of ${runtime.name}`}
                      title={runtime.freeQuota ? "Asks the agent for its plan windows. Costs nothing." : "Sends one short prompt, which costs a few tokens."}
                      onClick={() => refresh(runtime)}
                      className={button}
                    >
                      {refreshing === runtime.id ? "Asking…" : "Refresh quota"}
                    </button>
                  )}
                </>
              )}
              {runtime.installable && (!runtime.installed || updates[runtime.id]) && (
                <button type="button" disabled={installing !== null} aria-label={`${runtime.installed ? "Update" : "Install"} ${runtime.name}`} onClick={() => setAsked({ id: runtime.id, update: runtime.installed })} className={`${button} disabled:opacity-40`}>
                  {installing === runtime.id ? "Working…" : runtime.installed ? "Update" : "Install"}
                </button>
              )}
              {runtime.added && (
                <button type="button" aria-label={`Remove ${runtime.name}`} onClick={() => void client.removeAgent(runtime.id).then(readRuntimes, onError)} className={button}>
                  Remove
                </button>
              )}
            </li>
            );
          })}
        </ul>
        {runtimes.some((runtime) => runtime.browserSignIn) && (
          <p className="text-ui-meta text-ink-2">For Claude Code, Tandem keeps a one-year token in the Keychain, made just for it. Your own Claude login is not read.</p>
        )}
        {asked && (
          <div role="alertdialog" aria-label="Confirm install" className="flex flex-wrap items-center gap-space-2 rounded-radius-md bg-warn-bg p-space-3">
            <p className="selectable mr-auto text-ui-small break-all">
              Run <span className="font-mono">{runtimes.find((runtime) => runtime.id === asked.id)!.install}{asked.update ? "@latest" : ""}</span> on this Mac?
            </p>
            <button type="button" onClick={() => setAsked(null)} className={button}>
              Cancel
            </button>
            <button type="button" onClick={() => install(runtimes.find((runtime) => runtime.id === asked.id)!, asked.update)} className="h-[28px] rounded-radius-md bg-primary px-space-3 text-ui-small text-on-primary">
              Run it
            </button>
          </div>
        )}
        {said && (
          <p role="status" className="selectable rounded-radius-md bg-bg p-space-3 text-ui-small break-all">
            {said.text}
          </p>
        )}
        {told && (
          <p role={told.ok ? "status" : "alert"} className={`selectable rounded-radius-md p-space-3 text-ui-small break-all ${told.ok ? "bg-ok-bg text-ok" : "bg-danger-bg text-danger"}`}>
            {runtimes.find((runtime) => runtime.id === told.id)?.name}: {told.ok ? "done." : "it did not work."} {told.message}
          </p>
        )}
      </section>
      {adding && <AddAgent client={client} onClose={() => setAdding(false)} onAdded={readRuntimes} onError={onError} />}
      {edited && <KeySheet client={client} provider={edited} onDone={() => void reload()} onClose={() => setEditing(null)} />}
    </div>
  );
}
