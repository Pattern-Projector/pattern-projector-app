import { STORAGE_KEYS } from "@/lib/storage-keys";
import type { ViewMode } from "@/state";

/** The app's own colours, chosen in the menu. */
export type AppTheme = "light" | "dark";
/** How the pattern's lines are projected, chosen in the projection's Display panel. */
export type LineColour = "standard" | "green";

/**
 * "Green" used to be a third app theme. It only ever showed while projecting, so it's now the
 * projection's line colour, with the app dark around it.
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
    return localStorage.getItem(STORAGE_KEYS.LINE_COLOUR) === "green" ? "green" : "standard";
  } catch {
    return "standard";
  }
}

export function setLineColour(colour: LineColour) {
  try {
    localStorage.setItem(STORAGE_KEYS.LINE_COLOUR, colour);
  } catch {}
}

/** Sets the page's colours for a view: green lines only show while projecting. */
export function applyTheme(view: ViewMode) {
  const theme = view === "project" && getLineColour() === "green" ? "green" : getAppTheme();
  document.documentElement.dataset.theme = theme;
}
