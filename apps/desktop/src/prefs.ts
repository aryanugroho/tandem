// What this window remembers about how to look and where to start.
export type Theme = "system" | "light" | "dark";
export type OpenTo = "home" | "chat";

const themeKey = "tandem.theme";
const openKey = "tandem.openTo";
export const lastChatKey = "tandem.lastChat";

export const theme = () => (localStorage.getItem(themeKey) as Theme | null) ?? "system";
export const openTo = () => (localStorage.getItem(openKey) as OpenTo | null) ?? "home";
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
