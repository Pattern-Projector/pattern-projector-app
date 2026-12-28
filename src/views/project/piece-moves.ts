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
import { COPY_OF } from "@/lib/pattern-layers";
import * as Engine from "./engine";
import { svgSize } from "./place-pattern";

/**
 * Moving pieces on the pattern as it's shown. A piece is a data-piece group (or one in each
 * layer it's on). Its move is written as a transform on those groups, in front of the transform
 * they came with, which is kept in BASE so the move can be taken off again. The pattern's text
 * isn't changed: moves are kept beside it (settings.pieceMoves) and put on when it's shown.
 *
 * A fabric page shows copies of the pieces: <use>s of them (see writeFabricPages in the edit
 * view). Each copy has a move of its own, under its copy key, and the copies don't follow a move
 * of the piece they're a copy of: their transform takes that move off again.
 */
const BASE = "data-pp-base";
const SVG_NS = "http://www.w3.org/2000/svg";
/** A copy's key starts with this, so it can't be taken for a piece's name. */
const COPY = "copy:";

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

/** The transform an element came with, before any move was put on it. */
function baseTransformOf(el: Element): PieceMove {
  const probe = document.createElementNS(SVG_NS, "g");
  probe.setAttribute("transform", el.getAttribute(BASE) ?? el.getAttribute("transform") ?? "");
  return transformOf(probe);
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
  // A move on the pattern's page, as it's written in the group's own space.
  const localMove = (el: Element, move: PieceMove | undefined): PieceMove | null => {
    if (!move || isNoMove(move)) return null;
    const inside = insideGroups(el, svg);
    return multiply(invert(inside), multiply(fromPattern, multiply(move, multiply(units, inside))));
  };
  for (const g of groupsOf(svg)) restyle(g, localMove(g, moves[g.getAttribute("data-piece")!]), null);
  // After the pieces, since a copy takes off the move of the piece it shows.
  for (const copy of copiesOf(svg)) {
    const front = localMove(copy.el, moves[copy.key]);
    const own = copy.el.localName === "use";
    if (!own) restyle(copy.el, front, null);
    for (const use of leavesOf(copy.el)) restyle(use, own ? front : null, takenOff(use, svg));
  }
}

/**
 * Sets an element's transform to the one it came with (kept in BASE), with `front` before it and
 * `back` after it. With neither, it goes back to the one it came with.
 */
function restyle(el: Element, front: PieceMove | null, back: PieceMove | null) {
  const changed = el.hasAttribute(BASE);
  if (!front && !back && !changed) return;
  if (!changed) el.setAttribute(BASE, el.getAttribute("transform") ?? "");
  const base = el.getAttribute(BASE)!;
  if (!front && !back) {
    if (base) el.setAttribute("transform", base);
    else el.removeAttribute("transform");
    el.removeAttribute(BASE);
    return;
  }
  el.setAttribute("transform", [front && moveToSvg(front), base, back && moveToSvg(back)].filter(Boolean).join(" "));
}

/** A copy on a fabric's page: what it's a copy of, which one, and the fabric. */
interface Copy {
  el: Element;
  of: string;
  key: string;
  fabric: string;
}

/** The copies on the fabric pages, as the edit view wrote them (a copy's other half, opened out over a fold, shares its key). */
function copiesOf(svg: Element): Copy[] {
  const copies: Copy[] = [];
  for (const el of Array.from(svg.querySelectorAll("g[data-fabric] [data-paper-data]"))) {
    let data: { isLayoutCopy?: boolean; layoutCopyOf?: unknown; layoutCopyIndex?: unknown };
    try {
      data = JSON.parse(el.getAttribute("data-paper-data") || "{}");
    } catch {
      continue;
    }
    if (!data.isLayoutCopy) continue;
    const fabric = el.closest("g[data-fabric]")!.getAttribute("data-fabric")!;
    copies.push({ el, fabric, of: String(data.layoutCopyOf), key: `${COPY}${fabric}:${data.layoutCopyOf}:${Number(data.layoutCopyIndex) || 0}` });
  }
  return copies;
}

/** The <use>s in a copy: itself, or the ones in it (the piece and its part on each layer). */
function leavesOf(el: Element): Element[] {
  return el.localName === "use" ? [el] : Array.from(el.querySelectorAll("use"));
}

/**
 * Names the piece on each <use> of a copy, so the layers hidden on that piece are hidden on it too.
 * Patterns saved before pieces could show their own layers don't have it.
 */
export function nameCopies(root: Element) {
  const svg = patternSvgIn(root);
  if (!svg) return;
  for (const copy of copiesOf(svg)) for (const use of leavesOf(copy.el)) use.setAttribute(COPY_OF, copy.of);
}

/** The piece a picked box is of: the piece itself, or the one a copy on a fabric is of. */
export function pieceNamed(name: string): string | null {
  if (!name.startsWith(COPY)) return name;
  const svg = shownSvg();
  return (svg && copiesOf(svg).find((c) => c.key === name)?.of) ?? null;
}

/** What a <use> shows. */
function shownBy(use: Element, svg: Element): Element | null {
  const href = use.getAttribute("href") ?? use.getAttribute("xlink:href");
  if (!href?.startsWith("#")) return null;
  return svg.querySelector(`[id="${href.slice(1).replace(/["\\]/g, "")}"]`);
}

/**
 * What a copy takes off again: the move of the piece it shows (a <use> shows the piece as it is,
 * moved or not), so the copy stays where its fabric's page has it.
 */
function takenOff(use: Element, svg: Element): PieceMove | null {
  const piece = shownBy(use, svg);
  if (!piece?.hasAttribute(BASE)) return null;
  const off = multiply(baseTransformOf(piece), invert(transformOf(piece)));
  return isNoMove(off) ? null : off;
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
  // Read from the moves and the pattern itself, not from the piece list, which the projection doesn't have.
  let moved: Rect | null = null;
  for (const [name, move] of Object.entries(Engine.settings.pieceMoves)) {
    const box = name.startsWith(COPY) || isNoMove(move) ? null : boundsOf(name);
    if (!box) continue;
    const quad = movedQuad(box, move);
    const xs = quad.map((p) => p.x), ys = quad.map((p) => p.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    moved = unite(moved, { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y });
  }
  return moved;
}

/** The box round parts of the pattern, in pattern units: each part's own space and what takes it to the drawing's units. */
function boxOfParts(svg: SVGSVGElement, parts: { el: Element; to: PieceMove }[]): Rect | null {
  const units = unitsToPattern(svg);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  whileShown(svg, () => {
    for (const { el, to } of parts) {
      let box: DOMRect;
      try {
        box = (el as SVGGraphicsElement).getBBox();
      } catch {
        continue;
      }
      if (!box.width && !box.height) continue;
      // getBBox is in the part's own space, without its own transform.
      const toPattern = multiply(units, to);
      for (const [cx, cy] of [[box.x, box.y], [box.x + box.width, box.y], [box.x + box.width, box.y + box.height], [box.x, box.y + box.height]]) {
        const p = applyMove(toPattern, { x: cx, y: cy });
        x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
      }
    }
  });
  return x1 > x0 || y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** A piece's box on the pattern, or a copy's on its fabric, before it's moved, in pattern units. Null while it can't be measured (hidden). */
function boundsOf(name: string): Rect | null {
  const known = bounds.get(name);
  if (known) return known;
  const svg = shownSvg();
  if (!svg) return null;
  const parts = name.startsWith(COPY)
    ? copiesOf(svg)
        .filter((c) => c.key === name)
        .flatMap((c) =>
          leavesOf(c.el).flatMap((use) => {
            const piece = shownBy(use, svg);
            // A <use> shows the piece without the groups it's in.
            const own = multiply(baseTransformOf(c.el), use === c.el ? NO_MOVE : baseTransformOf(use));
            return piece ? [{ el: piece, to: multiply(insideGroups(c.el, svg), multiply(own, baseTransformOf(piece))) }] : [];
          }),
        )
    : groupsOf(svg, name).map((g) => ({ el: g, to: multiply(insideGroups(g, svg), baseTransformOf(g)) }));
  const rect = boxOfParts(svg, parts);
  if (rect) bounds.set(name, rect);
  return rect;
}

/** The pieces of the pattern's page, each with its box where it's been moved to. */
function patternPieceBoxes(): { name: string; quad: Quad }[] {
  const boxes: { name: string; quad: Quad }[] = [];
  for (const piece of PrepEngine.cachedPrepData?.pieces ?? []) {
    if (!piece.visible) continue;
    const box = boundsOf(piece.id);
    if (box) boxes.push({ name: piece.id, quad: movedQuad(box, Engine.settings.pieceMoves[piece.id] ?? NO_MOVE) });
  }
  return boxes;
}

/** The pieces shown (the copies on the fabric's page, when a fabric's is), each with its box where it's been moved to. */
export function pieceBoxes(): { name: string; quad: Quad }[] {
  const svg = shownSvg();
  const page = Engine.settings.page;
  if (!svg || !page || page === "pattern" || !svg.querySelector(`g[data-fabric="${page.replace(/["\\]/g, "")}"]`)) return patternPieceBoxes();
  const boxes: { name: string; quad: Quad }[] = [];
  for (const key of new Set(copiesOf(svg).filter((c) => c.fabric === page).map((c) => c.key))) {
    const box = boundsOf(key);
    if (box) boxes.push({ name: key, quad: movedQuad(box, Engine.settings.pieceMoves[key] ?? NO_MOVE) });
  }
  return boxes;
}

/** Where a piece's middle is now. */
export function pieceCentre(name: string): { x: number; y: number } | null {
  const box = boundsOf(name);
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
