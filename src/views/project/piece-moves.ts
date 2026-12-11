import * as PrepEngine from "@/views/import/engine";
import {
  NO_MOVE,
  applyMove,
  invert,
  isNoMove,
  moveToSvg,
  movedQuad,
  multiply,
  rectCentre,
  type PieceMove,
  type PieceMoves,
  type Quad,
  type Rect,
} from "@/lib/piece-moves";
import * as Engine from "./engine";
import { svgSize } from "./place-pattern";

/**
 * Moving pieces on the pattern as it's shown. A piece is a data-piece group (or one in each
 * layer it's on). Its move is written as a transform on those groups, in front of the transform
 * they came with, which is kept in BASE so the move can be taken off again. The pattern's text
 * isn't changed: moves are kept beside it (settings.pieceMoves) and put on when it's shown.
 */
const BASE = "data-pp-base";

let layer: HTMLElement | null = null;
/** Each piece's box before it's moved, so it's measured once. */
const bounds = new Map<string, Rect>();

/**
 * While a piece is moved the pattern is shown as it is on the page, not as the GPU's picture of
 * it: that picture takes a moment to make again, so it's swapped in once it's ready.
 */
let held = false;

export function isPieceHeld(): boolean {
  return held;
}

export function holdPieces(on: boolean) {
  held = on;
  layer?.closest(".project-workspace")?.classList.toggle("moving-piece", on);
}

/** The element the pattern is shown in. */
export function setPieceLayer(el: HTMLElement) {
  layer = el;
  bounds.clear();
  reach.clear();
}

/** How far the whole pattern and each fabric reach, measured once. */
const reach = new Map<string, Rect | null>();

/** How far things reach is measured again next time: pieces have moved. */
export function forgetPieceReach() {
  reach.clear();
}

/** Boxes are measured again next time: the pattern or what's shown has changed. */
export function forgetPieceBounds() {
  bounds.clear();
  reach.clear();
}

const toMove = (m: DOMMatrix | SVGMatrix): PieceMove => [m.a, m.b, m.c, m.d, m.e, m.f];

function transformOf(el: Element): PieceMove {
  const list = (el as SVGGraphicsElement).transform?.baseVal;
  const matrix = list?.consolidate()?.matrix;
  return matrix ? toMove(matrix) : NO_MOVE;
}

/** The pattern's drawing units as pattern units (96 per inch from its top left). */
function unitsToPattern(svg: SVGSVGElement): PieceMove {
  const vb = svg.viewBox?.baseVal;
  if (!vb || !vb.width || !vb.height) return NO_MOVE;
  const { width, height } = svgSize(svg);
  const sx = width / vb.width, sy = height / vb.height;
  return [sx, 0, 0, sy, -vb.x * sx, -vb.y * sy];
}

/** What's applied to a group by the groups it's in. */
function insideGroups(g: Element, svg: Element): PieceMove {
  let m = NO_MOVE;
  for (let el = g.parentElement; el && el !== svg; el = el.parentElement) m = multiply(transformOf(el), m);
  return m;
}

function groupsOf(svg: Element, name?: string): Element[] {
  return Array.from(svg.querySelectorAll("g[data-piece]")).filter((g) => name === undefined || g.getAttribute("data-piece") === name);
}

function patternSvgIn(root: Element | null): SVGSVGElement | null {
  if (!root) return null;
  return (root.localName === "svg" ? root : root.querySelector("svg")) as SVGSVGElement | null;
}

/** Puts pieces where they've been moved to (and back where they were, for those with no move). */
export function applyPieceMoves(root: Element | null = layer, moves: PieceMoves = Engine.settings.pieceMoves) {
  const svg = patternSvgIn(root);
  if (!svg) return;
  const units = unitsToPattern(svg);
  const fromPattern = invert(units);
  for (const g of groupsOf(svg)) {
    const move = moves[g.getAttribute("data-piece")!];
    const moved = g.hasAttribute(BASE);
    if (!move && !moved) continue;
    if (!moved) g.setAttribute(BASE, g.getAttribute("transform") ?? "");
    const base = g.getAttribute(BASE)!;
    if (!move || isNoMove(move)) {
      if (base) g.setAttribute("transform", base);
      else g.removeAttribute("transform");
      g.removeAttribute(BASE);
      continue;
    }
    const inside = insideGroups(g, svg);
    const local = multiply(invert(inside), multiply(fromPattern, multiply(move, multiply(units, inside))));
    g.setAttribute("transform", `${moveToSvg(local)} ${base}`.trim());
  }
}

/** The pattern's SVG, wherever it's shown. */
function shownSvg(): SVGSVGElement | null {
  return patternSvgIn(layer ?? document.querySelector(".pattern-layer:not(.mirrored-layer):not(.magnifier-content)"));
}

/** Measures with the pattern drawn: while the GPU draws it the SVG is hidden, and a hidden SVG can't be measured. */
function whileShown<T>(svg: SVGSVGElement, measure: () => T): T {
  const before = { value: svg.style.getPropertyValue("display"), priority: svg.style.getPropertyPriority("display") };
  svg.style.setProperty("display", "block", "important");
  try {
    return measure();
  } finally {
    if (before.value) svg.style.setProperty("display", before.value, before.priority);
    else svg.style.removeProperty("display");
  }
}

/** A box in pattern units from a measured box in the pattern's drawing units, or null if it has no size. */
function boxInPattern(svg: SVGSVGElement, box: DOMRect): Rect | null {
  if (!box.width && !box.height) return null;
  const units = unitsToPattern(svg);
  const a = applyMove(units, { x: box.x, y: box.y }), b = applyMove(units, { x: box.x + box.width, y: box.y + box.height });
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

function unite(a: Rect | null, b: Rect | null): Rect | null {
  if (!a || !b) return a ?? b;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

function measuredReach(key: string, measure: (svg: SVGSVGElement) => DOMRect | null): Rect | null {
  if (reach.has(key)) return reach.get(key) ?? null;
  const svg = shownSvg();
  if (!svg) return null;
  let box: Rect | null = null;
  try {
    const measured = whileShown(svg, () => measure(svg));
    box = measured ? boxInPattern(svg, measured) : null;
  } catch {
    box = null;
  }
  // Not kept while the pattern has nothing to measure yet (it's still opening).
  if (box) reach.set(key, box);
  return box;
}

/** Everything drawn in the pattern, as it lies now, in pattern units: it can run past the page's edges. */
export function patternReach(): Rect | null {
  return measuredReach("all", (svg) => svg.getBBox());
}

/**
 * Where the page shown can reach, in pattern units: past its own edges, to take in the pieces
 * that have gone over them (those moved by hand on the pattern's page; the copies on a fabric's).
 */
export function pageReach(pageId: string): Rect | null {
  if (pageId !== "pattern") {
    const id = pageId.replace(/["\\]/g, "");
    return measuredReach(`page:${id}`, (svg) => (svg.querySelector(`g[data-fabric="${id}"]`) as SVGGraphicsElement | null)?.getBBox() ?? null);
  }
  let moved: Rect | null = null;
  for (const box of pieceBoxes()) {
    if (isNoMove(Engine.settings.pieceMoves[box.name] ?? NO_MOVE)) continue;
    const xs = box.quad.map((p) => p.x), ys = box.quad.map((p) => p.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    moved = unite(moved, { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y });
  }
  return moved;
}

/** A piece's box on the pattern before it's moved, in pattern units. Null while it can't be measured (hidden). */
function pieceBounds(name: string): Rect | null {
  const known = bounds.get(name);
  if (known) return known;
  const svg = shownSvg();
  if (!svg) return null;
  const units = unitsToPattern(svg);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  whileShown(svg, () => {
    for (const g of groupsOf(svg, name)) {
      let box: DOMRect;
      try {
        box = (g as SVGGraphicsElement).getBBox();
      } catch {
        continue;
      }
      if (!box.width && !box.height) continue;
      // getBBox is in the group's own space, without its own transform.
      const probe = document.createElementNS("http://www.w3.org/2000/svg", "g");
      probe.setAttribute("transform", g.getAttribute(BASE) ?? g.getAttribute("transform") ?? "");
      const toPattern = multiply(units, multiply(insideGroups(g, svg), transformOf(probe)));
      for (const [cx, cy] of [[box.x, box.y], [box.x + box.width, box.y], [box.x + box.width, box.y + box.height], [box.x, box.y + box.height]]) {
        const p = applyMove(toPattern, { x: cx, y: cy });
        x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
      }
    }
  });
  if (!(x1 > x0 || y1 > y0)) return null;
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  bounds.set(name, rect);
  return rect;
}

/** The pieces shown, each with its box where it's been moved to. */
export function pieceBoxes(): { name: string; quad: Quad }[] {
  const boxes: { name: string; quad: Quad }[] = [];
  for (const piece of PrepEngine.cachedPrepData?.pieces ?? []) {
    if (!piece.visible) continue;
    const box = pieceBounds(piece.id);
    if (box) boxes.push({ name: piece.id, quad: movedQuad(box, Engine.settings.pieceMoves[piece.id] ?? NO_MOVE) });
  }
  return boxes;
}

/** Where a piece's middle is now. */
export function pieceCentre(name: string): { x: number; y: number } | null {
  const box = pieceBounds(name);
  return box ? applyMove(Engine.settings.pieceMoves[name] ?? NO_MOVE, rectCentre(box)) : null;
}

/** The svg with the pieces' notes of where they started taken out, for a file that leaves the app. */
export function withoutPieceBase(svg: string): string {
  return svg.replace(new RegExp(` ${BASE}="[^"]*"`, "g"), "");
}

// Steps back through moves, turns and flips while the pieces are unlocked.
const history: PieceMoves[] = [];
const MAX_HISTORY = 50;

/** Notes where the pieces are now, before a change. */
export function rememberPieceMoves(before: PieceMoves = Engine.settings.pieceMoves) {
  history.push(structuredClone(before));
  if (history.length > MAX_HISTORY) history.shift();
}

export function canUndoPieces(): boolean {
  return history.length > 0;
}

/** Puts the pieces back as they were before the last change. True if there was one. */
export function undoPieceMoves(): boolean {
  const last = history.pop();
  if (!last) return false;
  Engine.settings.pieceMoves = last;
  return true;
}

export function forgetPieceHistory() {
  history.length = 0;
}
