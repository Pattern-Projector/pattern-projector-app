import { t } from "@/lib/i18n";
import { transformPointSafe, type Matrix3x3 } from "@/lib/canvas-utils";
import { getMoveCursor, getRotateCursor } from "@/lib/handle-cursor";
import type { Quad } from "@/lib/piece-moves";

/** Pieces can be moved: the lock is open, and the Show toolbar it's in is too. */
export function piecesEditable(s: { piecesUnlocked: boolean; showLayers: boolean; isCalibrating: boolean }): boolean {
  return s.piecesUnlocked && s.showLayers && !s.isCalibrating;
}

type Pt = { x: number; y: number };

/** The same as the edit view's: bigger for a finger. */
function isCoarsePointer(): boolean {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches) return true;
  return typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 0;
}

/** The app's purple, so what's picked matches the rest of the toolbar; marks on it, and the ring round it, take the theme's too. */
const KEY = "var(--primary-contrast)";
const ON_KEY = "var(--btn-text)";
const RING = "var(--card-bg)";

const n = (v: number) => +v.toFixed(2);
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The marks on a round button are the cards' colour on the key colour, like the edit view's. */
const line = (x1: number, y1: number, x2: number, y2: number) =>
  `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${ON_KEY}" stroke-width="1.75" stroke-linecap="round" style="pointer-events: none;"/>`;

/** A small filled arrowhead at `tip`, pointing along (dx, dy). */
function arrowHead(tip: Pt, dx: number, dy: number, size: number): string {
  const bx = tip.x - dx * size, by = tip.y - dy * size;
  const sx = -dy * size * 0.8, sy = dx * size * 0.8;
  return `<polygon points="${n(tip.x)},${n(tip.y)} ${n(bx + sx)},${n(by + sy)} ${n(bx - sx)},${n(by - sy)}" fill="${ON_KEY}" style="pointer-events: none;"/>`;
}

/** Four-way arrows: Move. */
function moveMarks(c: Pt, r: number): string {
  const arm = r * 0.55;
  return [[1, 0], [0, 1], [-1, 0], [0, -1]]
    .map(([dx, dy]) => line(c.x - dx * (arm - 3), c.y - dy * (arm - 3), c.x + dx * (arm - 3), c.y + dy * (arm - 3)) + arrowHead({ x: c.x + dx * arm, y: c.y + dy * arm }, dx, dy, 3))
    .join("");
}

/** A curved arrow: Turn. */
function turnMarks(c: Pt, r: number): string {
  const arcR = r * 0.5;
  const at = (deg: number) => ({ x: c.x + arcR * Math.cos((deg * Math.PI) / 180), y: c.y + arcR * Math.sin((deg * Math.PI) / 180) });
  const from = at(-150), to = at(-30);
  // The arc's end, and the arrowhead pointing on round the circle from there.
  const ox = to.x - c.x, oy = to.y - c.y, len = Math.hypot(ox, oy);
  const tangent = { x: (oy / len) * 3.5, y: (-ox / len) * 3.5 };
  const side = { x: (ox / len) * 3, y: (oy / len) * 3 };
  return (
    `<path d="M ${n(from.x)} ${n(from.y)} A ${n(arcR)} ${n(arcR)} 0 1 0 ${n(to.x)} ${n(to.y)}" fill="none" stroke="${ON_KEY}" stroke-width="1.75" stroke-linecap="round" style="pointer-events: none;"/>` +
    `<polygon points="${n(to.x + tangent.x)},${n(to.y + tangent.y)} ${n(to.x + side.x)},${n(to.y + side.y)} ${n(to.x - side.x)},${n(to.y - side.y)}" fill="${ON_KEY}" style="pointer-events: none;"/>`
  );
}

/** A shape and its mirror image either side of a line: Flip. */
function flipMarks(c: Pt, r: number, upAndDown = false): string {
  const h = r * 0.42, gap = r * 0.12, w = r * 0.5;
  // Side to side, or (turned a quarter) top to bottom.
  const pt = (along: number, across: number) => (upAndDown ? `${n(c.x + across)},${n(c.y + along)}` : `${n(c.x + along)},${n(c.y + across)}`);
  const tri = (sign: number, filled: boolean) =>
    `<polygon points="${pt(sign * gap * 1.5, -h)} ${pt(sign * gap * 1.5, h)} ${pt(sign * w, h)}" ` +
    (filled ? `fill="${ON_KEY}"` : `fill="none" stroke="${ON_KEY}" stroke-width="1.75" stroke-linejoin="round"`) +
    ` style="pointer-events: none;"/>`;
  const bar = upAndDown ? line(c.x - h - gap, c.y, c.x + h + gap, c.y) : line(c.x, c.y - h - gap, c.x, c.y + h + gap);
  return bar + tri(-1, true) + tri(1, false);
}

/**
 * A round button, like the ones above a picked piece in the edit view, in the theme's purple. What a press on it does is in gestures/pieces.ts, which finds it by data-piece-action.
 */
function button(action: "move" | "rotate" | "flip" | "flip-v", name: string, c: Pt, r: number, title: string, marks: string, cursor: string): string {
  return (
    `<g class="piece-handle" data-piece-action="${action}" data-piece="${escapeAttr(name)}" style="pointer-events: auto; cursor: ${escapeAttr(cursor)};">` +
    `<title>${escapeAttr(title)}</title>` +
    `<circle cx="${n(c.x)}" cy="${n(c.y)}" r="${n(r + 4)}" fill="rgba(0,0,0,0)"/>` +
    `<circle cx="${n(c.x)}" cy="${n(c.y)}" r="${n(r)}" fill="${KEY}" stroke="${RING}" stroke-width="2"/>` +
    marks +
    `</g>`
  );
}

/**
 * The pieces when they can be moved, like the edit view's picked piece: a faint outline round
 * each, and on the one picked a soft outline with round buttons above it to move, turn and flip
 * it. Drawn on the screen (not turned with the pattern) so the buttons stay upright and the same
 * size. `under` goes beneath what's drafted on the pattern, and `over` above it.
 */
export function renderPieceHandles(boxes: { name: string; quad: Quad }[], selected: string | null, view: Matrix3x3, area: { width: number; height: number }): { under: string; over: string } {
  let under = "";
  let over = "";
  const r = isCoarsePointer() ? 17 : 11;
  for (const box of boxes) {
    const pts = box.quad.map((p) => transformPointSafe(p, view));
    if (pts.some((p) => !p)) continue;
    const corners = pts as Pt[];
    const points = corners.map((p) => `${n(p.x)},${n(p.y)}`).join(" ");
    if (box.name !== selected) {
      under += `<polygon class="piece-outline" points="${points}" fill="none" stroke="${KEY}" stroke-width="1.25" stroke-dasharray="6 4" stroke-linejoin="round" opacity="0.8" style="pointer-events: none;"/>`;
      continue;
    }

    // A wide, faint glow under a thin line, with rounded corners.
    const join = `stroke-linejoin="round" fill="none"`;
    under +=
      `<polygon class="piece-outline selected" points="${points}" ${join} stroke="${KEY}" stroke-width="6" opacity="0.2" style="pointer-events: none;"/>` +
      `<polygon points="${points}" ${join} stroke="${KEY}" stroke-width="1.5" opacity="1" style="pointer-events: none;"/>` +
      // The piece itself moves when it's dragged.
      `<polygon class="piece-hit" points="${points}" fill="rgba(0,0,0,0)" style="pointer-events: auto; cursor: ${escapeAttr(getMoveCursor())};"/>`;

    // Above the top edge: the one whose middle is highest on the screen.
    const mids = corners.map((p, i) => {
      const q = corners[(i + 1) % 4];
      return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    });
    const top = mids.reduce((a, b) => (b.y < a.y ? b : a));
    const pitch = 2 * (r + (isCoarsePointer() ? 6 : 4));
    // Four buttons in a row, centred on the middle of the top edge.
    const half = 1.5 * pitch + r + 8;
    const cx = Math.min(Math.max(top.x, half), Math.max(half, area.width - half));
    const cy = Math.min(Math.max(top.y - (20 + r), r + 8), Math.max(r + 8, area.height - r - 8));
    const at = (i: number) => ({ x: cx + (i - 1.5) * pitch, y: cy });
    over +=
      button("move", box.name, at(0), r, t("Project.movePiece"), moveMarks(at(0), r), getMoveCursor()) +
      button("rotate", box.name, at(1), r, t("Common.rotate"), turnMarks(at(1), r), getRotateCursor()) +
      button("flip", box.name, at(2), r, t("Common.flipHorizontal"), flipMarks(at(2), r), "pointer") +
      button("flip-v", box.name, at(3), r, t("Common.flipVertical"), flipMarks(at(3), r, true), "pointer");
  }
  return { under, over };
}
