import { STORAGE_KEYS } from "@/lib/storage-keys";

/** The app's own colours, chosen in the menu. */
export type AppTheme = "light" | "dark";
/** How the pattern's lines and background are projected in Project view. */
export type LineColour = "light" | "dark" | "green";

/**
 * "Green" used to be a third app theme. It only ever showed while projecting, so it's now a
 * projection colour mode, with the app keeping its own light/dark theme around it.
 */
function moveGreenTheme() {
  try {
    if (localStorage.getItem(STORAGE_KEYS.THEME) === "green") {
      localStorage.setItem(STORAGE_KEYS.THEME, "dark");
      localStorage.setItem(STORAGE_KEYS.LINE_COLOUR, "green");
    }
  } catch {}
}

export function getAppTheme(): AppTheme {
  moveGreenTheme();
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEYS.THEME);
  } catch {}
  if (saved === "light" || saved === "dark") return saved;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function setAppTheme(theme: AppTheme) {
  try {
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
  } catch {}
}

export function getLineColour(): LineColour {
  moveGreenTheme();
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.LINE_COLOUR);
    if (saved === "light" || saved === "dark" || saved === "green") return saved;
  } catch {}
  return getAppTheme();
}

export function setLineColour(colour: LineColour) {
  try {
    localStorage.setItem(STORAGE_KEYS.LINE_COLOUR, colour);
  } catch {}
}

export function nextLineColour(colour: LineColour): LineColour {
  if (colour === "light") return "dark";
  if (colour === "dark") return "green";
  return "light";
}

/** Sets the app UI theme (always light or dark; projection line/background colour is separate). */
export function applyTheme() {
  document.documentElement.dataset.theme = getAppTheme();
}
