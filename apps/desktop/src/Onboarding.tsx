import { Check, Folder, Lock, Plus, X } from "@wonderblok/icons/react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import type { Client, RuntimeChoice } from "./api.ts";
import { CastGrid, Face } from "./Companion.tsx";
import { cast } from "./companion-art.ts";
import type { Shell } from "./connect.ts";
import { BrandMark, TandemMark } from "./parts.tsx";
import { saveCompanion, useCompanion } from "./prefs.ts";
import { KeySheet, ProviderMark } from "./Providers.tsx";
import { useProviders } from "./useProviders.ts";

const doneKey = "tandem.onboarded";
/** Set from Settings: the next start shows the setup again, whatever was made since. */
const redoKey = "tandem.setupAgain";

/** Shows the setup again at the next start. */
export function setUpAgain() {
  localStorage.setItem(redoKey, "yes");
  location.reload();
}
/** Whose mark a built-in agent wears. */
const vendors: Record<string, string> = { claude: "anthropic", codex: "openai" };

/** Only a first run: never finished, and nothing made yet. */
export async function needsOnboarding(client: Client): Promise<boolean> {
  if (localStorage.getItem(redoKey)) return true;
  if (localStorage.getItem(doneKey)) return false;
  try {
    const [projects, sessions] = await Promise.all([client.projects(), client.sessions()]);
    return projects.length === 0 && sessions.length === 0;
  } catch {
    // The app says what is wrong better than a welcome would.
    return false;
  }
}

type Props = { client: Client; shell?: Shell; pickFolder(): Promise<string | null> };

const primary = "h-[32px] rounded-radius-md bg-primary px-space-4 text-ui-strong text-on-primary";
const plain = "h-[32px] rounded-radius-md px-space-3";
const secondary = "h-[28px] shrink-0 rounded-radius-md border border-line px-space-3";
const card = "rounded-radius-ml border border-line bg-surface p-space-4";
const steps = ["Companion", "Storage", "Agents"];

/** The welcome and its three steps, then the app itself. */
export function FirstRun({ children, ...props }: Props & { children: ReactNode }) {
  const [step, setStep] = useState(0);
  if (step > 3) return children;
  const finish = () => {
    localStorage.setItem(doneKey, "yes");
    localStorage.removeItem(redoKey);
    setStep(4);
  };
  return (
    <div className="flex h-screen flex-col bg-ground">
      <header data-tauri-drag-region className="relative flex h-[48px] shrink-0 items-center justify-center gap-space-4">
        {/* It cannot be skipped, but it can be closed; Settings has a way back to it. */}
        <button type="button" aria-label="Close setup" onClick={finish} className="absolute top-space-3 right-space-4 flex size-[28px] items-center justify-center rounded-radius-full text-ink-2">
          <X size={16} aria-hidden="true" />
        </button>
        {step > 0 && (
          <ol aria-label="Setup" className="flex items-center gap-space-4">
            {steps.map((name, index) => (
              <li key={name} aria-current={step === index + 1 ? "step" : undefined} className={`flex items-center gap-space-2 ${step === index + 1 ? "font-semibold" : "text-ink-2"}`}>
                <span className={`flex size-[20px] items-center justify-center rounded-radius-full text-ui-label ${step > index ? "bg-primary text-on-primary" : "bg-bg"}`}>
                  {step > index + 1 ? <Check size={12} aria-label="Done" /> : index + 1}
                </span>
                {name}
              </li>
            ))}
          </ol>
        )}
      </header>
      <main className="flex flex-1 overflow-y-auto px-space-5 pb-space-7">
        {/* Centred while it fits, and scrolled from the top when it does not. */}
        <div className={`m-auto flex w-full flex-col gap-space-4 ${step ? "max-w-[580px]" : "max-w-[700px]"}`}>
          {step === 0 && <Welcome onNext={() => setStep(1)} />}
          {step === 1 && <PickCompanion onNext={() => setStep(2)} />}
          {step === 2 && <StorageStep {...props} onBack={() => setStep(1)} onNext={() => setStep(3)} />}
          {step === 3 && <AgentsStep client={props.client} onBack={() => setStep(2)} onNext={finish} />}
        </div>
      </main>
    </div>
  );
}

function Welcome({ onNext }: { onNext(): void }) {
  return (
    <div className="flex flex-col items-center gap-space-4 text-center">
      <TandemMark size={44} />
      <h1 className="text-ui-heading">Many agents, one partner to talk to.</h1>
      <p className="text-ink-2">Tandem is an agentic development environment (ADE) for your Mac.</p>
      <p className="text-ink-2">You talk to one coordinator. It splits the work into threads, picks an agent for each and checks the results with you.</p>
      <ul aria-label="Companions" className="flex flex-wrap justify-center gap-space-2">
        {Object.entries(cast).map(([id, member]) => (
          <li key={id} className="flex flex-col items-center gap-space-1 text-ui-meta text-ink-2">
            <span className="flex size-[52px] items-center justify-center rounded-radius-ml" style={{ backgroundColor: member.bg }}>
              <Face id={id as keyof typeof cast} size={40} />
            </span>
            {member.name}
          </li>
        ))}
      </ul>
      <p className="text-ui-meta text-ink-2">One companion works beside you. Pick it next.</p>
      <p className="mt-space-3 text-ui-label text-ink-2">Bring the agents and providers you already use</p>
      <ul className="flex flex-wrap justify-center gap-space-2">
        {["Claude Code", "Codex", "Antigravity", "Anthropic", "OpenAI", "Google", "Ollama", "Any ACP agent"].map((name) => (
          <li key={name} className="rounded-radius-full border border-line px-space-3 py-space-1">
            {name}
          </li>
        ))}
      </ul>
      <button type="button" onClick={onNext} className={`${primary} mt-space-3`}>
        Pick your companion
      </button>
    </div>
  );
}

function PickCompanion({ onNext }: { onNext(): void }) {
  const chosen = useCompanion();
  const [name, setName] = useState(chosen.name);
  const carryOn = (quiet: boolean) => {
    saveCompanion({ name: name.trim() || cast[chosen.id].name, quiet });
    onNext();
  };
  return (
    <>
      <h1 className="text-ui-heading">Welcome to Tandem. Pick your companion.</h1>
      <p className="text-ink-2">A partner that works next to you and walks you through setup. Change it, rename it or turn it into a plain icon later.</p>
      <CastGrid
        picked={chosen.id}
        onPick={(id) => {
          // A name of the user's own stays; a character's name follows the character.
          if (name === cast[chosen.id].name) setName(cast[id].name);
          saveCompanion({ id });
        }}
      />
      <div className="flex items-center gap-space-4">
        <span className="flex size-[128px] shrink-0 items-center justify-center rounded-radius-ml" style={{ backgroundColor: cast[chosen.id].bg }}>
          <Face id={chosen.id} mood="ok" size={104} motion="hi" />
        </span>
        <label className="flex min-w-0 flex-1 flex-col gap-space-1 text-ui-label text-ink-2">
          Give it a name
          <input value={name} maxLength={24} onChange={(event) => setName(event.target.value)} className="h-[32px] rounded-radius-md border border-line bg-surface px-space-3 text-ink" />
        </label>
      </div>
      <div className="flex justify-end gap-space-2">
        <button type="button" onClick={() => carryOn(true)} className={plain}>
          Use a plain icon
        </button>
        <button type="button" onClick={() => carryOn(false)} className={primary}>
          Continue with {name.trim() || cast[chosen.id].name}
        </button>
      </div>
    </>
  );
}

/** What the companion says while it helps, or nothing in quiet mode. */
function Says({ mood, children }: { mood: "ok" | "idle"; children: ReactNode }) {
  const { id, quiet } = useCompanion();
  if (quiet) return null;
  return (
    <div className="flex items-center gap-space-3">
      <Face id={id} mood={mood} size={56} />
      <p className="rounded-radius-ml px-space-3 py-space-2" style={{ backgroundColor: cast[id].bg }}>
        {children}
      </p>
    </div>
  );
}

function StorageStep({ client, shell, pickFolder, onBack, onNext }: Props & { onBack(): void; onNext(): void }) {
  const { name } = useCompanion();
  const [root, setRoot] = useState<string | null>();
  const [failed, setFailed] = useState("");
  const [moving, setMoving] = useState(false);
  const fail = (cause: unknown) => setFailed((cause as Error).message);
  const read = useCallback(() => client.storage().then((use) => setRoot(use.root), fail), [client]);
  useEffect(() => void read(), [read]);
  const choose = async (restart: () => Promise<void>) => {
    setFailed("");
    try {
      const folder = await pickFolder();
      if (!folder) return;
      setMoving(true);
      await client.chooseStorage(folder);
      // The daemon opens the storage folder as it starts.
      await restart();
      await read();
    } catch (cause) {
      fail(cause);
    } finally {
      setMoving(false);
    }
  };
  return (
    <>
      <Says mood="ok">Nice to meet you! I'm {name}. Where should I keep our work?</Says>
      <h1 className="text-ui-heading">Where should we keep your work?</h1>
      <p className="text-ink-2">Pick the folder you already use for your work. Tandem reads it, and everything inside it, as it is, and writes notes there only when you approve.</p>
      <div className={`${card} flex flex-col gap-space-3`}>
        <div className="flex items-center gap-space-3">
          <Folder size={24} className="shrink-0 text-accent" aria-hidden="true" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="selectable font-mono break-all">{root === undefined ? "…" : root === null ? "No folder chosen yet" : root.replace(/^\/Users\/[^/]+/, "~")}</span>
            <span className="text-ui-meta text-ink-2">Plain files you own. Tandem never moves or renames them.</span>
          </div>
          {shell && (
            <button type="button" disabled={moving} onClick={() => void choose(shell.restart)} className={secondary}>
              {moving ? "Moving…" : "Choose…"}
            </button>
          )}
        </div>
        <p className="text-ui-meta text-ink-2">
          Tandem makes no folders of its own in it except one hidden .tandem, for your settings, so a backup or a new laptop starts as before. Agents write in it only when you approve.
        </p>
      </div>
      {failed && (
        <p role="alert" className="selectable rounded-radius-md bg-danger-bg p-space-3 text-danger">
          {failed}
        </p>
      )}
      <p className="flex items-center gap-space-2 text-ui-meta text-ink-2">
        <Lock size={14} aria-hidden="true" />
        API keys and sign-ins go to the macOS Keychain, never into this folder.
      </p>
      <div className="flex justify-end gap-space-2">
        <button type="button" onClick={onBack} className={plain}>
          Back
        </button>
        <button type="button" disabled={moving} onClick={onNext} className={primary}>
          Continue
        </button>
      </div>
    </>
  );
}

/** The word of a command that names the agent: not the launcher, not a flag. */
export const agentName = (command: string) =>
  (command.split(/\s+/).find((word) => word && !word.includes("=") && !/^(-.*|npx|npm|exec|bun|bunx|x|uvx|pnpm|dlx|node|python3?|env|run)$/.test(word)) ?? "")
    .split("/")
    .pop()!
    .slice(0, 40);

function AgentsStep({ client, onBack, onNext }: { client: Client; onBack(): void; onNext(): void }) {
  const { name, quiet } = useCompanion();
  const [runtimes, setRuntimes] = useState<RuntimeChoice[]>();
  const [command, setCommand] = useState("");
  const [failed, setFailed] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const fail = useCallback((cause: unknown) => setFailed((cause as Error).message), []);
  const [providers, reload] = useProviders(client, fail, true);
  const readRuntimes = useCallback(() => void client.runtimes().then(setRuntimes, fail), [client, fail]);
  useEffect(readRuntimes, [readRuntimes]);
  const found = (runtimes ?? []).filter((each) => each.installed).map((each) => each.name);
  const edited = providers.find((provider) => provider.id === editing);
  const add = (event: FormEvent) => {
    event.preventDefault();
    setFailed("");
    client.addAgent({ name: agentName(command), command, env: [] }).then(() => {
      setCommand("");
      readRuntimes();
    }, fail);
  };
  return (
    <>
      {runtimes && (
        <Says mood="idle">
          {found.length
            ? `I looked around: ${new Intl.ListFormat("en").format(found)} ${found.length > 1 ? "are" : "is"} already here. I can use ${found.length > 1 ? "them" : "it"}.`
            : "I looked around and found no agent yet. An API key is enough to start."}
        </Says>
      )}
      <h1 className="text-ui-heading">Which agents should we work with?</h1>
      <p className="text-ink-2">Tandem runs the agents you already use. Add more any time in Settings.</p>
      <section aria-label="Bring your own agent" className={`${card} flex flex-col gap-space-3`}>
        <h2 className="text-ui-strong">
          Bring your own agent <span className="text-ui-meta font-normal text-ink-2">· found on this Mac</span>
        </h2>
        {runtimes?.map((runtime) => (
          <div key={runtime.id} className="flex items-center gap-space-3">
            <BrandMark model={vendors[runtime.id] ?? ""} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-ui-strong">{runtime.name}</span>
              <span className="selectable text-ui-meta break-all text-ink-2">
                {!runtime.installed ? `Not installed. ${runtime.install}` : runtime.browserSignIn ? "Installed. Sign in under Settings > Providers." : runtime.signIn ? `Installed. Sign in with: ${runtime.signIn}` : "Installed"}
              </span>
            </div>
            {runtime.installed && <span className="shrink-0 rounded-radius-full bg-ok-bg px-space-2 text-ui-label text-ok">Ready</span>}
          </div>
        ))}
      </section>
      <form aria-label="Connect over ACP" onSubmit={add} className={`${card} flex flex-col gap-space-3`}>
        <h2 className="text-ui-strong">
          Connect over ACP <span className="text-ui-meta font-normal text-ink-2">· any agent that speaks the Agent Client Protocol</span>
        </h2>
        <div className="flex gap-space-2">
          <input aria-label="Command" value={command} placeholder="npx my-agent --acp" onChange={(event) => setCommand(event.target.value)} className="h-[28px] min-w-0 flex-1 rounded-radius-md border border-line bg-surface px-space-3 font-mono" />
          <button type="submit" disabled={!agentName(command)} className={`${secondary} disabled:opacity-40`}>
            <Plus size={14} className="mr-space-1 inline" aria-hidden="true" />
            Add
          </button>
        </div>
      </form>
      <section aria-label="Or use an API key" className={`${card} flex flex-col gap-space-3`}>
        <h2 className="text-ui-strong">Or use an API key</h2>
        <div className="flex flex-wrap gap-space-2">
          {providers.map((provider) => (
            <button
              key={provider.id}
              type="button"
              disabled={provider.local}
              onClick={() => setEditing(provider.id)}
              className="flex h-[28px] items-center gap-space-2 rounded-radius-full border border-line px-space-3 disabled:text-ink-2"
            >
              <ProviderMark id={provider.id} />
              {provider.name}
              {provider.key && <Check size={12} className="text-ok" aria-label="has a key" />}
            </button>
          ))}
        </div>
      </section>
      {failed && (
        <p role="alert" className="selectable rounded-radius-md bg-danger-bg p-space-3 break-words text-danger">
          {failed}
        </p>
      )}
      <div className="flex justify-end gap-space-2">
        <button type="button" onClick={onBack} className={plain}>
          Back
        </button>
        <button type="button" onClick={onNext} className={primary}>
          {quiet ? "Start" : `Start with ${name}`}
        </button>
      </div>
      {edited && <KeySheet client={client} provider={edited} onDone={reload} onClose={() => setEditing(null)} />}
    </>
  );
}
