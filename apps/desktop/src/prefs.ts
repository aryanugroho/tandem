// What this window remembers about how to look and where to start.
import { useSyncExternalStore } from "react";
import { cast } from "./companion-art.ts";

export type CompanionId = keyof typeof cast;
export type Theme = "system" | "light" | "dark";
export type OpenTo = "home" | "chat";

const themeKey = "tandem.theme";
const openKey = "tandem.openTo";
export const lastChatKey = "tandem.lastChat";

// What is stored may be from another version, or edited by hand.
function stored<T extends string>(key: string, known: readonly T[]): T {
  const value = localStorage.getItem(key) as T;
  return known.includes(value) ? value : known[0]!;
}
export const theme = () => stored<Theme>(themeKey, ["system", "light", "dark"]);
export const openTo = () => stored<OpenTo>(openKey, ["home", "chat"]);
export const saveOpenTo = (value: OpenTo) => localStorage.setItem(openKey, value);

const menuKey = "tandem.menuBar";
const menuListeners = new Set<() => void>();
export const menuBarOn = () => localStorage.getItem(menuKey) !== "off";
export function saveMenuBar(on: boolean) {
  localStorage.setItem(menuKey, on ? "on" : "off");
  menuListeners.forEach((heard) => heard());
}
export const useMenuBar = () => useSyncExternalStore((heard) => (menuListeners.add(heard), () => void menuListeners.delete(heard)), menuBarOn);

/** What the notch comes out for. */
export type Alerts = { needs: boolean; plans: boolean; quota: boolean };
const alertsKey = "tandem.alerts";
export function alerts(): Alerts {
  let found: Partial<Alerts> = {};
  try {
    found = (JSON.parse(localStorage.getItem(alertsKey) ?? "{}") as Partial<Alerts> | null) ?? {};
  } catch {
    // Edited by hand: everything on.
  }
  return { needs: found.needs !== false, plans: found.plans !== false, quota: found.quota !== false };
}
export const saveAlert = (name: keyof Alerts, on: boolean) => localStorage.setItem(alertsKey, JSON.stringify({ ...alerts(), [name]: on }));

const macIsDark = () => window.matchMedia("(prefers-color-scheme: dark)");

function paint() {
  const chosen = theme();
  document.documentElement.dataset["theme"] = chosen === "system" ? (macIsDark().matches ? "dark" : "light") : chosen;
}

export function saveTheme(value: Theme) {
  localStorage.setItem(themeKey, value);
  paint();
}

/** Puts the theme on the page, and follows the Mac while it says "system". */
export function followTheme() {
  const mac = macIsDark();
  paint();
  mac.addEventListener("change", paint);
  // Another window of the app, such as the menu bar's panel, follows a theme picked in this one.
  window.addEventListener("storage", paint);
  return () => {
    mac.removeEventListener("change", paint);
    window.removeEventListener("storage", paint);
  };
}

/** The character that keeps the user company. `quiet` puts the plain Tandem mark in its place. */
export type CompanionChoice = { id: CompanionId; name: string; quiet: boolean; peeks: boolean };

const companionKey = "tandem.companion";
const listeners = new Set<() => void>();

const storedCompanion = () => localStorage.getItem(companionKey) ?? "{}";

function parseCompanion(text: string): CompanionChoice {
  let found: Partial<CompanionChoice> = {};
  try {
    found = (JSON.parse(text) as Partial<CompanionChoice> | null) ?? {};
  } catch {
    // Edited by hand: the defaults below.
  }
  const id = found.id && Object.hasOwn(cast, found.id) ? found.id : "duo";
  const name = typeof found.name === "string" && found.name.trim() ? found.name : cast[id].name;
  return { id, name, quiet: found.quiet === true, peeks: found.peeks !== false };
}

export function saveCompanion(change: Partial<CompanionChoice>) {
  const now = parseCompanion(storedCompanion());
  const next = { ...now, ...change };
  // A name that was never given follows the character.
  if (change.id && change.name === undefined && now.name === cast[now.id].name) next.name = cast[change.id].name;
  localStorage.setItem(companionKey, JSON.stringify(next));
  listeners.forEach((heard) => heard());
}

export function useCompanion() {
  const text = useSyncExternalStore((heard) => (listeners.add(heard), () => void listeners.delete(heard)), storedCompanion);
  return parseCompanion(text);
}

/** macOS would "correct" names, paths and code as they are typed, so each box says not to as it is stepped into. */
export function typeAsTyped(): () => void {
  const plain = ({ target }: Event) => {
    if (!(target instanceof HTMLElement)) return;
    target.setAttribute("spellcheck", "false");
    target.setAttribute("autocorrect", "off");
    target.setAttribute("autocapitalize", "off");
  };
  document.addEventListener("focusin", plain);
  return () => document.removeEventListener("focusin", plain);
}
