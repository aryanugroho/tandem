// What this window remembers about how to look and where to start.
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
  return () => mac.removeEventListener("change", paint);
}
