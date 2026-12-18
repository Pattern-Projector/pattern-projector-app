/**
 * A big pattern takes seconds to bring into the edit view on a slow tablet: its SVG is cleaned up,
 * then paper.js reads it in. What that comes to, the first step of its history, is kept (one for
 * each pattern), so opening the same file again puts it straight in, as Undo does.
 *
 * It's only for the very same file, opened by the very same build of the app: anything else and
 * the pattern's brought in from its SVG as before.
 */
import { getConfig, openedPatternConfigKey, setConfig } from "@/lib/storage";

/** What bringing a pattern in came to. */
interface OpenedPattern {
  /** The file and the build it was brought in by (see sourceKey). */
  source: string;
  /** The pattern, as paper.js's JSON. */
  paperJSON: string;
  /** The edit settings bringing it in set (the rest come from the file, as they did then). */
  settings: Record<string, unknown>;
}

/** Not while the app's being worked on: its code changes without a new build. */
const enabled = !(import.meta.env.DEV && import.meta.env.MODE === "development");

/** The file (its whole text) and this build of the app, as one string. */
export async function sourceKey(svg: string): Promise<string> {
  const bytes = new TextEncoder().encode(svg);
  let hash = "";
  if (globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    hash = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  } else {
    // No Web Crypto (an insecure page): two quick hashes of the text, and its length.
    let h1 = 0x811c9dc5;
    let h2 = 0x9747b28c;
    for (let i = 0; i < bytes.length; i++) {
      h1 = Math.imul(h1 ^ bytes[i], 16777619);
      h2 = Math.imul(h2 ^ bytes[i], 2246822507) ^ (h2 >>> 13);
    }
    hash = `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
  }
  return `${__BUILD_ID__}:${bytes.length}:${hash}`;
}

/** What the pattern came to when this file was last brought in, if it's this file and this build. */
export async function readOpened(projectId: string, source: string): Promise<OpenedPattern | null> {
  if (!enabled || !projectId) return null;
  const kept = await getConfig<OpenedPattern>(openedPatternConfigKey(projectId));
  return kept && kept.source === source && typeof kept.paperJSON === "string" ? kept : null;
}

/** Keeps what the pattern came to, in place of what was kept for it before. */
export function keepOpened(projectId: string, opened: OpenedPattern): void {
  if (!enabled || !projectId) return;
  void setConfig(openedPatternConfigKey(projectId), opened);
}

/** The settings that differ between before and after, as they are after. */
export function settingsChanged(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
  const changed: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (k === "paperJSON") continue;
    const now = JSON.stringify(after[k]);
    if (JSON.stringify(before[k]) !== now) changed[k] = now === undefined ? undefined : JSON.parse(now);
  }
  return changed;
}
