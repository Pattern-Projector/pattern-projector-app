import { state } from "@/state";
import { t } from "@/lib/i18n";

/** A file's name as a pattern's name: no extension, and spaces for dashes and underscores. */
export function formatPatternName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^/.]+$/, "");
  const withSpaces = withoutExt.replace(/[-_.]+/g, " ").replace(/\s+/g, " ").trim();
  return withSpaces || withoutExt;
}

/**
 * A pattern on its way in, from the moment it's chosen until the view it opens in takes over.
 * The library covers itself with a loader while one is, so a slow file picker or a big file never
 * looks like a tap that did nothing. Null when nothing is opening; "" before its name is known.
 */
let openingFile: string | null = null;
let clearsOnLeaving = false;

export function openingName(): string | null {
  return openingFile;
}

/** What the loader says: the pattern's name once it's known. */
export function openingText(name: string | null): string {
  return name ? t("Core.openingNamed").replace("{name}", formatPatternName(name)) : t("Core.openingFile");
}

/** Shows the loader in the library. Leaving the library clears it. */
export function startOpening(name = "") {
  openingFile = name;
  if (!clearsOnLeaving) {
    clearsOnLeaving = true;
    state.onViewChange((view) => {
      if (view !== "load") openingFile = null;
    });
  }
  if (state.view === "load") state.triggerNotify();
}

/** Takes the loader away: the file was cancelled, or couldn't be opened. */
export function stopOpening() {
  if (openingFile === null) return;
  openingFile = null;
  if (state.view === "load") state.triggerNotify();
}

/** Waits until the loader is on screen, so work that holds up the page can't keep it from showing. */
export function afterPaint(): Promise<void> {
  return new Promise((resolve) => {
    // A hidden tab (or a test page) may never draw a frame: don't wait for one long.
    const fallback = setTimeout(resolve, 100);
    if (typeof requestAnimationFrame !== "function") return;
    requestAnimationFrame(() => setTimeout(() => {
      clearTimeout(fallback);
      resolve();
    }, 0));
  });
}
