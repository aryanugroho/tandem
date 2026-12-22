import { type ReactNode, useState } from "react";
import { setUpAgain } from "./Onboarding.tsx";
import { Toggle } from "./parts.tsx";
import { type UpdateMode, useUpdates } from "./Updates.tsx";
import { type Alerts, alerts, type OpenTo, openTo, saveAlert, saveMenuBar, saveOpenTo, saveTheme, type Theme, theme, useMenuBar } from "./prefs.ts";

const themes: [Theme, string][] = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
];

const told: [keyof Alerts, string][] = [
  ["needs", "A thread needs me"],
  ["plans", "A plan finishes"],
  ["quota", "A provider is below 20%"],
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-space-2">
      <h3 className="text-ui-label text-ink-2">{title}</h3>
      <div className="rounded-radius-ml border border-line bg-surface px-space-4">{children}</div>
    </section>
  );
}

export function General() {
  const [look, setLook] = useState(theme);
  const [start, setStart] = useState(openTo);
  const updates = useUpdates();
  const menuBar = useMenuBar();
  const [telling, setTelling] = useState(alerts);
  const said = {
    idle: "",
    checking: "Checking…",
    current: "You have the latest version.",
    available: `Version ${updates?.version} is available.`,
    installing: `Installing version ${updates?.version}…`,
    ready: `Version ${updates?.version} is ready. Restart to use it.`,
    failed: updates?.error,
  };
  return (
    <>
      <Section title="Appearance">
        <div className="flex h-[48px] items-center gap-space-3">
          <span id="theme" className="flex-1">
            Theme
          </span>
          <div role="group" aria-labelledby="theme" className="flex gap-space-1 rounded-radius-md bg-bg p-space-1">
            {themes.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={look === value}
                onClick={() => {
                  saveTheme(value);
                  setLook(value);
                }}
                className={`h-[24px] rounded-radius-sm border px-space-3 ${look === value ? "border-line bg-field font-semibold shadow-sm" : "border-transparent text-ink-2"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </Section>
      <Section title="Startup">
        <label className="flex h-[48px] items-center gap-space-3">
          <span className="flex-1">Open to</span>
          <select
            value={start}
            onChange={(event) => {
              const value = event.target.value as OpenTo;
              saveOpenTo(value);
              setStart(value);
            }}
            className="h-[28px] rounded-radius-md border border-line bg-surface px-space-2"
          >
            <option value="home">Home</option>
            <option value="chat">Last chat</option>
          </select>
        </label>
      </Section>
      <Section title="Menu bar">
        <div className="flex min-h-[48px] items-center gap-space-3 py-space-2">
          <span className="flex-1">
            Show Tandem in the menu bar
            <span className="block text-ui-meta text-ink-2">⌥ Space opens it, unless another app holds those keys. Tandem keeps running when its window is closed.</span>
          </span>
          <Toggle label="Show Tandem in the menu bar" on={menuBar} onChange={saveMenuBar} />
        </div>
      </Section>
      <Section title="Notifications">
        {told.map(([name, label]) => (
          <div key={name} className="flex h-[48px] items-center gap-space-3 border-line [&+div]:border-t">
            <span className="flex-1">{label}</span>
            <Toggle
              label={label}
              on={telling[name]}
              onChange={(on) => {
                saveAlert(name, on);
                setTelling(alerts());
              }}
            />
          </div>
        ))}
      </Section>
      {updates && (
        <Section title="Updates">
          <label className="flex h-[48px] items-center gap-space-3">
            <span className="flex-1">Updates</span>
            <select
              value={updates.mode}
              onChange={(event) => updates.setMode(event.target.value as UpdateMode)}
              className="h-[28px] rounded-radius-md border border-line bg-surface px-space-2"
            >
              <option value="auto">Install automatically</option>
              <option value="ask">Ask me first</option>
              <option value="never">Never check</option>
            </select>
          </label>
          <div className="flex min-h-[48px] items-center gap-space-3 border-t border-line">
            <span className="flex-1">
              Check now
              <span className="block text-ui-meta text-ink-2">{said[updates.status]}</span>
            </span>
            <button type="button" disabled={["checking", "installing", "ready"].includes(updates.status)} onClick={updates.check} className="h-[28px] rounded-radius-md border border-line px-space-3">
              Check
            </button>
          </div>
        </Section>
      )}
      <Section title="Setup">
        <div className="flex h-[48px] items-center gap-space-3">
          <span className="flex-1">Welcome, companion, storage and agents</span>
          <button type="button" onClick={setUpAgain} className="h-[28px] rounded-radius-md border border-line px-space-3">
            Set up again
          </button>
        </div>
      </Section>
    </>
  );
}
