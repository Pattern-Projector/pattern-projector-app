import { STORAGE_KEYS } from "@/lib/storage-keys";

/**
 * How far a recent pattern's card has drifted on the library page: a small tilt (degrees) and
 * offset (px). Each time a pattern is opened its card drifts a little more, like papers on a
 * cutting table, until the broom tidies them all straight again. Kept per pattern id, so a card
 * stays where it drifted to and doesn't jump when the page is drawn again.
 */
interface Drift {
  tilt: number;
  x: number;
  y: number;
}

const MAX_TILT = 3;
const MAX_OFFSET = 4;
/** Once the tilts add up to this many degrees, the broom comes out. */
const MESSY_TILT = 4;

const STILL: Drift = { tilt: 0, x: 0, y: 0 };

function read(): Record<string, Drift> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.CARD_DRIFT) || "{}");
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

function write(drifts: Record<string, Drift>) {
  try {
    localStorage.setItem(STORAGE_KEYS.CARD_DRIFT, JSON.stringify(drifts));
  } catch {
    // Storage can be off; the cards just stay straight.
  }
}

const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));
const round = (v: number) => Math.round(v * 10) / 10;

/** A step of size between min and max, either way. */
function step(min: number, max: number, random: () => number) {
  const size = min + random() * (max - min);
  return random() < 0.5 ? -size : size;
}

export function getDrift(id: string): Drift {
  return read()[id] ?? STILL;
}

/** Moves a card a little further from straight, when its pattern is opened. */
export function nudgeDrift(id: string, random: () => number = Math.random) {
  const drifts = read();
  const d = drifts[id] ?? STILL;
  drifts[id] = {
    tilt: round(clamp(d.tilt + step(0.5, 1.3, random), MAX_TILT)),
    x: round(clamp(d.x + step(0.5, 1.5, random), MAX_OFFSET)),
    y: round(clamp(d.y + step(0.5, 1.5, random), MAX_OFFSET)),
  };
  write(drifts);
}

/** Forgets cards whose patterns are no longer on the page. */
export function keepDrift(ids: string[]) {
  const drifts = read();
  const kept = Object.fromEntries(Object.entries(drifts).filter(([id]) => ids.includes(id)));
  if (Object.keys(kept).length !== Object.keys(drifts).length) write(kept);
}

/** Whether the cards are messy enough to sweep. */
export function isMessy(): boolean {
  const total = Object.values(read()).reduce((sum, d) => sum + Math.abs(d.tilt), 0);
  return total >= MESSY_TILT;
}

/** Straightens every card. */
export function tidyDrift() {
  write({});
}
