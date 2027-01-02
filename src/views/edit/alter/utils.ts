import * as Engine from "@/views/edit/engine";
import { PATH_COLOR } from "@/views/edit/engine/ink";
import { ownStyleKeyOf } from "@/views/edit/engine/size-outlines";
import { heldCopies, heldGhosts } from "./held-piece";
import { copiesAmong } from "./line-copies";
import { alterState, getHelperGroup } from "./state";

export function parseLengthToPx(str: string, defaultUnit: "in" | "cm" = "in"): number {
  if (!str) return 0;
  const trimmed = str.trim().toLowerCase();
  let unit = defaultUnit;
  let numStr = trimmed;

  if (trimmed.endsWith("cm")) {
    unit = "cm";
    numStr = trimmed.replace("cm", "").trim();
  } else if (trimmed.endsWith("mm")) {
    const mm = parseFloat(trimmed.replace("mm", "").trim());
    return isNaN(mm) ? 0 : (mm / 10 / 2.54) * 96;
  } else if (trimmed.endsWith("in") || trimmed.endsWith('"')) {
    unit = "in";
    numStr = trimmed.replace(/in|"|''/g, "").trim();
  }

  let val = 0;
  if (numStr.includes("/")) {
    const parts = numStr.split(/\s+/);
    if (parts.length === 2) {
      const whole = parseFloat(parts[0]);
      const [num, den] = parts[1].split("/").map(Number);
      val = (isNaN(whole) ? 0 : whole) + (den ? num / den : 0);
    } else {
      const [num, den] = numStr.split("/").map(Number);
      val = den ? num / den : 0;
    }
  } else {
    val = parseFloat(numStr) || 0;
  }

  return unit === "cm" ? (val / 2.54) * 96 : val * 96;
}

/** A length in inches as a fraction (to the nearest `parts` of an inch), or in cm as a decimal. */
export function formatFractionOrDecimal(val: number, unit: "in" | "cm" = "in", parts = 8): string {
  if (unit === "cm") {
    return Number(val.toFixed(2)).toString();
  }
  if (Math.abs(val) < 1e-4) return "0";
  const sign = val < 0 ? "-" : "";
  const abs = Math.abs(val);
  const whole = Math.floor(abs);
  let num = Math.round((abs - whole) * parts);
  if (num === 0) return `${sign}${whole}`;
  if (num === parts) return `${sign}${whole + 1}`;
  let den = parts;
  while (num % 2 === 0 && den % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  return whole === 0 ? `${sign}${num}/${den}` : `${sign}${whole} ${num}/${den}`;
}

/**
 * Whether an item is the grainline or a line in it. An alteration never cuts, joins or reshapes
 * it: it stays straight and at its angle, moved whole if its part of the piece moves.
 */
export function isGrainPart(item: paper.Item): boolean {
  for (let i: paper.Item | null = item; i && i.className !== "Layer"; i = i.parent) {
    if (i.data?.isGrainline) return true;
  }
  return false;
}

/** What's in a piece, item by item: groups are opened up, except notches, grainlines and stamps. */
export function piecesOf(item: paper.Item, out: paper.Item[]) {
  const d = item.data || {};
  if (d.isHelper || item.name === "fabricBoundary") return;
  const whole = d.isNotch || d.isGrainline || d.isArrowGroup || d.isStamp;
  if ((item.className === "Group" || item.className === "Layer") && !whole) {
    for (const child of [...(item.children ?? [])]) piecesOf(child, out);
  } else {
    out.push(item);
  }
}

export function joinBoundaryPaths(layer: paper.Layer): paper.Path | null {
  const scope = Engine.paperScope;
  if (!scope || !layer) return null;

  const rawPaths = layer.getItems({
    match: (i: paper.Item) => !i.data?.isHelper && i.name !== "fabricBoundary" && i.className === "Path" && !isGrainPart(i) && !Engine.isSetAside(i),
  }) as paper.Path[];

  if (rawPaths.length === 0) return null;

  const openCandidates = rawPaths.filter((p) => !p.closed && p.length > 20);

  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < openCandidates.length; i++) {
      const p1 = openCandidates[i];
      if (!p1.parent) continue;

      if (p1.segments.length > 2 && p1.firstSegment.point.getDistance(p1.lastSegment.point) < 20) {
        p1.closed = true;
        openCandidates.splice(i, 1);
        changed = true;
        break;
      }

      for (let j = i + 1; j < openCandidates.length; j++) {
        const p2 = openCandidates[j];
        // Each size has its own lines: one size's are never joined to another's.
        if (!p2.parent || p1.data?.layer !== p2.data?.layer) continue;

        const d1 = p1.firstSegment.point.getDistance(p2.firstSegment.point);
        const d2 = p1.firstSegment.point.getDistance(p2.lastSegment.point);
        const d3 = p1.lastSegment.point.getDistance(p2.firstSegment.point);
        const d4 = p1.lastSegment.point.getDistance(p2.lastSegment.point);

        const minDist = Math.min(d1, d2, d3, d4);
        if (minDist < 20) {
          p1.join(p2, 20);
          openCandidates.splice(j, 1);
          if (p1.segments.length > 2 && p1.firstSegment.point.getDistance(p1.lastSegment.point) < 20) {
            p1.closed = true;
            openCandidates.splice(i, 1);
          }
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }

  const allPaths = layer.getItems({
    match: (i: paper.Item) => !i.data?.isHelper && i.name !== "fabricBoundary" && i.className === "Path" && !isGrainPart(i) && !Engine.isSetAside(i),
  }) as paper.Path[];

  allPaths.sort((a, b) => (b.bounds.width * b.bounds.height) - (a.bounds.width * a.bounds.height));
  return chosenLine(layer) ?? (allPaths[0] || null);
}

/** Which side of a piece its centre front (or fold) is on. */
type CentreFrontSide = "left" | "right" | "top" | "bottom";

/**
 * Where a bodice piece's centre front is: the side a "centre front" or "fold" label is nearest,
 * or else the side its longest straight line is on (the centre front is usually the longest
 * straight edge). Up and down only when a level line is clearly the longest.
 */
export function findCentreFrontSide(layer: paper.Layer): CentreFrontSide {
  const paths = layer.getItems({
    match: (i: paper.Item) => !i.data?.isHelper && i.name !== "fabricBoundary" && i.className === "Path" && !Engine.isSetAside(i),
  }) as paper.Path[];
  let pieceBounds: paper.Rectangle | null = null;
  for (const p of paths) pieceBounds = pieceBounds ? pieceBounds.unite(p.bounds) : p.bounds.clone();
  if (!pieceBounds) return "left";
  const centre = pieceBounds.center;

  const texts = layer.getItems({ match: (i: paper.Item) => !i.data?.isHelper && i.className === "PointText" });
  for (const t of texts) {
    const content = ((t as paper.PointText).content || "").toLowerCase();
    if (/cent(er|re) front|\bcf\b|fold/.test(content)) {
      if (t.bounds.center.x > centre.x + 5) return "right";
      if (t.bounds.center.x < centre.x - 5) return "left";
    }
  }

  // A straight line counts only if it's at least an inch and a good part of the piece's size: a
  // short one could be anywhere. With none, the template stands upright.
  const minRun = Math.max(96, 0.2 * Math.max(pieceBounds.width, pieceBounds.height));
  const longest: Record<CentreFrontSide, number> = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const p of paths) {
    for (const run of Engine.straightRuns(p)) {
      if (run.length < minRun) continue;
      const d = run.to.subtract(run.from);
      const mid = run.from.add(run.to).divide(2);
      const side: CentreFrontSide =
        Math.abs(d.y) >= Math.abs(d.x) ? (mid.x > centre.x ? "right" : "left") : mid.y > centre.y ? "bottom" : "top";
      longest[side] = Math.max(longest[side], run.length);
    }
  }
  const upright = Math.max(longest.left, longest.right);
  const level = Math.max(longest.top, longest.bottom);
  if (level > upright * 1.15) return longest.bottom > longest.top * 1.15 ? "bottom" : "top";
  return longest.right > longest.left * 1.15 ? "right" : "left";
}

/** What floats over the canvas: the rail, the toolbar and the drawer. */
export const OVERLAYS = ".app-rail, .edit-panel-strip, .edit-drawer-slot";

/** At least this much of the canvas, each way, is used for a template, even with menus over it. */
const MIN_CLEAR = 0.7;

/**
 * The part of the canvas clear of the rail, the toolbar and the drawer, in pattern units. Each
 * one is cut off from whichever side loses least (so a toolbar along the top takes the top, not
 * everything beside it), and what's left is never less than most of the canvas, so whatever goes
 * there is big enough to see.
 */
export function clearViewArea(): paper.Rectangle | null {
  const view = Engine.paperScope?.view;
  if (!view || view.bounds.width < 1 || view.bounds.height < 1) return null;
  const canvas = (view.element as HTMLElement | undefined)?.getBoundingClientRect();
  if (!canvas || canvas.width < 1 || canvas.height < 1) return view.bounds.clone();
  let { left, top, right, bottom } = canvas;
  for (const el of document.querySelectorAll<HTMLElement>(OVERLAYS)) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.right <= left || r.left >= right || r.bottom <= top || r.top >= bottom) continue;
    const cuts = [
      { side: "top", keep: (bottom - Math.max(top, r.bottom)) * (right - left) },
      { side: "bottom", keep: (Math.min(bottom, r.top) - top) * (right - left) },
      { side: "left", keep: (right - Math.max(left, r.right)) * (bottom - top) },
      { side: "right", keep: (Math.min(right, r.left) - left) * (bottom - top) },
    ].sort((a, b) => b.keep - a.keep);
    const best = cuts[0].side;
    if (best === "top") top = Math.max(top, r.bottom);
    else if (best === "bottom") bottom = Math.min(bottom, r.top);
    else if (best === "left") left = Math.max(left, r.right);
    else right = Math.min(right, r.left);
  }
  // Never less than most of the canvas: grown about its middle, kept on the canvas.
  const grow = (lo: number, hi: number, min: number, from: number, to: number): [number, number] => {
    if (hi - lo >= min) return [lo, hi];
    const mid = Math.min(Math.max((lo + hi) / 2, from + min / 2), to - min / 2);
    return [mid - min / 2, mid + min / 2];
  };
  [left, right] = grow(left, right, canvas.width * MIN_CLEAR, canvas.left, canvas.right);
  [top, bottom] = grow(top, bottom, canvas.height * MIN_CLEAR, canvas.top, canvas.bottom);
  const toPattern = (x: number, y: number) => view.viewToProject(new Engine.paperScope!.Point(x - canvas.left, y - canvas.top));
  return new Engine.paperScope!.Rectangle(toPattern(left, top), toPattern(right, bottom));
}

/** How much of the clear part of the screen a template can take up. */
const TEMPLATE_FILL = 0.9;

/**
 * Where a template goes, standing upright: `width` by `height` (its true size), in the middle of
 * the clear part of the screen, with room above it for its buttons. Smaller only when it wouldn't
 * fit there. Sideways, its height goes across the screen.
 */
export function templateBox(width: number, height: number, sideways = false): paper.Rectangle {
  const scope = Engine.paperScope!;
  const clear = clearViewArea() ?? new scope.Rectangle(100, 100, 600, 500);
  // Room above it for its Turn and Flip buttons.
  const row = Engine.topButtonRow(clear, Engine.settings.zoom || 1);
  const buttons = clear.top - row.y + row.r;
  const area = new scope.Rectangle(clear.left, clear.top + buttons, clear.width, Math.max(clear.height - buttons, clear.height / 2));
  const across = (sideways ? area.height : area.width) * TEMPLATE_FILL;
  const down = (sideways ? area.width : area.height) * TEMPLATE_FILL;
  const ratio = width / height;
  const h = Math.min(height, down, across / ratio);
  const w = h * ratio;
  return new scope.Rectangle(area.center.x - w / 2, area.center.y - h / 2, w, h);
}

/**
 * The pieces being altered as they were, dashed under them: just their outlines (the cutting
 * lines), so text and marks aren't doubled.
 */
export function renderOriginalGhost() {
  if (!Engine.paperScope || !Engine.paperScope.project || !alterState.originalLayerName) return;
  const scope = Engine.paperScope;
  // A princess seam's centre front shows as it was too.
  const origLayers = [alterState.originalLayerName, alterState.cfOriginalLayerName]
    .map((name) => scope.project.layers.find((l) => l.name === name))
    .filter((l): l is paper.Layer => !!l);
  if (origLayers.length === 0) return;

  const hGroup = getHelperGroup();
  hGroup.children.find((c) => c.data?.isOriginalGhost)?.remove();

  const ghostGroup = new scope.Group();
  ghostGroup.data = { isHelper: true, isOriginalGhost: true };
  for (const layer of origLayers) {
    for (const outline of heldGhosts(layer, () => outlinesOf(layer, true))) {
      const ghost = outline.clone({ insert: false });
      ghost.data = { isHelper: true, isOriginalGhost: true };
      Engine.keepLayer(outline, ghost);
      ghost.strokeColor = new scope.Color(PATH_COLOR);
      ghost.dashArray = [5, 4];
      ghost.strokeWidth = 1.5;
      ghost.strokeScaling = false;
      ghost.opacity = 0.6;
      ghost.fillColor = null;
      ghostGroup.addChild(ghost);
    }
  }
  hGroup.insertChild(0, ghostGroup);
}

/**
 * A piece's outlines: its biggest closed shapes, and its lines joined round it (a cutting line
 * drawn as open lines, as from a PDF), the biggest of them. A logo or a letter can be closed, so
 * size decides, not being closed. With neither, its longest lines. `shownOnly` leaves out lines
 * that are hidden (another size, say).
 */
export function outlinesOf(layer: paper.Layer, shownOnly = false): paper.PathItem[] {
  // The layer itself doesn't count: an original is kept hidden.
  const isShown = (item: paper.Item) => {
    for (let i: paper.Item = item; i && i !== layer; i = i.parent) if (!i.visible) return false;
    return true;
  };
  const paths = layer.getItems({
    match: (i: paper.Item) => (i.className === "Path" || i.className === "CompoundPath") && !i.data?.isHelper && i.name !== "fabricBoundary" && i.parent?.className !== "CompoundPath" && !Engine.isSetAside(i) && (!shownOnly || isShown(i)),
  }) as paper.PathItem[];
  const closed = paths.filter((p) => p.className === "CompoundPath" || (p as paper.Path).closed);
  const joined = joinedOutline(paths.filter((p): p is paper.Path => p.className === "Path"))?.outline;
  const shapes = joined ? [...closed, joined] : closed;
  const pool = shapes.length ? shapes : paths;
  const size = (p: paper.PathItem) => (shapes.length ? p.bounds.area : p.bounds.width + p.bounds.height);
  const biggest = Math.max(0, ...pool.map(size));
  return pool.filter((p) => size(p) >= biggest * 0.2);
}

/**
 * A name for a piece's altered copy that no piece has yet: "Piece 2 (Altered)", or
 * "Piece 2 (Altered 2)" and on if that's taken (pieces are found by name while they're altered).
 */
export function alteredName(original: string): string {
  const taken = new Set(Engine.paperScope?.project.layers.map((l) => l.name) ?? []);
  let name = `${original} (Altered)`;
  for (let n = 2; taken.has(name); n++) name = `${original} (Altered ${n})`;
  return name;
}

/** A piece's lines drawn on top of others just like them (line-copies.ts). Not the parts of a compound shape, or marks with parts of their own. */
function copiedLines(piece: paper.Layer): Set<paper.Path> {
  const isMark = (i: paper.Item | null) => !!(i?.data?.isHelper || i?.data?.isNotch);
  return copiesAmong(
    piece.getItems({
      match: (i: paper.Item) => i.className === "Path" && i.parent?.className !== "CompoundPath" && !isMark(i) && !isMark(i.parent) && !isGrainPart(i) && !Engine.isSetAside(i),
    }) as paper.Path[],
  );
}

/** A copy of something on a piece, without the lines in `left`; null when it's one of them. */
function cloneWithout(item: paper.Item, left: ReadonlySet<paper.Item>): paper.Item | null {
  if (left.has(item)) return null;
  const copy = item.clone({ insert: false, deep: true });
  if (left.size === 0 || !item.children) return copy;
  const all = (of: paper.Item) => of.getItems({ match: () => true });
  const copied = all(copy);
  all(item).forEach((inside, i) => left.has(inside) && copied[i].remove());
  return copy;
}

/**
 * Rebuilds the altered layer as a fresh copy of the original piece (without helpers or the
 * fabric outline), so an alteration always starts from the unaltered piece. A line drawn
 * several times over is copied once. A princess seam's centre front passes its own pair.
 */
export function resetAlteredLayer(
  originalName = alterState.originalLayerName,
  alteredName = alterState.alteredLayerName,
): { origLayer: paper.Layer | null; alteredLayer: paper.Layer | null } {
  const layers = Engine.paperScope!.project.layers;
  const origLayer = (originalName && layers.find((l) => l.name === originalName)) || null;
  const alteredLayer = (alteredName && layers.find((l) => l.name === alteredName)) || null;
  if (origLayer && alteredLayer) {
    alteredLayer.removeChildren();
    const copies = heldCopies(origLayer, () => copiedLines(origLayer));
    for (const item of origLayer.children) {
      if (item.data?.isHelper || item.name === "fabricBoundary" || Engine.isSetAside(item)) continue;
      const copy = cloneWithout(item, copies);
      if (copy) alteredLayer.addChild(copy);
    }
  }
  return { origLayer, alteredLayer };
}

/** Cuts a path at each crossing and returns the pieces. */
export function splitPathAtCrossings(path: paper.Path, crossings: paper.CurveLocation[]): paper.Path[] {
  const pieces: paper.Path[] = [path];
  for (const ix of [...crossings].sort((a, b) => b.offset - a.offset)) {
    const split = path.splitAt(ix.offset);
    if (split) pieces.push(split);
  }
  return pieces;
}

/** Sets the seam allowance the alterations use (hinge inside, or add), as typed, in `unit` unless it says. */
export function useSeamAllowance(value: string, unit: "in" | "cm" = alterState.seamAllowanceUnit || "in") {
  alterState.seamAllowanceUnit = unit;
  alterState.seamAllowanceStr = value;
  alterState.seamAllowancePx = parseLengthToPx(value, unit);
}

/** A closed outline: a closed line, or a compound shape. */
export function isClosedShape(item: paper.Item): item is paper.PathItem {
  return (item.className === "Path" && (item as paper.Path).closed) || item.className === "CompoundPath";
}

/** Whether a line is a size that's hidden on its piece, or an old outline kept to compare: alterations leave those alone. */
export function isHiddenSize(item: paper.Item): boolean {
  if (Engine.isSetAside(item)) return true;
  const hidden = Engine.hiddenLayersOn(item.layer);
  for (let at: paper.Item | null = item; at; at = at.parent) if (hidden.has(at.data?.layer)) return true;
  return false;
}

/** A piece's closed outlines, of the sizes shown, from the biggest (one set as its cutting line first). */
export function closedOutlines(layer: paper.Layer): paper.PathItem[] {
  const shapes = layer.getItems({
    match: (i: paper.Item) => isClosedShape(i) && !i.data?.isHelper && !i.data?.isNotch && !i.parent?.data?.isNotch && i.parent?.className !== "CompoundPath" && !isHiddenSize(i),
  }) as paper.PathItem[];
  // One marked as it (keepCuttingLine in dart-geometry.ts) comes first, after a seam allowance added round it.
  const isSet = shapes.some((s) => s.data?.isCuttingLine);
  const rank = (s: paper.PathItem) => (!isSet ? 0 : s.data?.isSeamAllowance ? 0 : s.data?.isCuttingLine ? 1 : 2);
  return shapes.sort((a, b) => rank(a) - rank(b) || b.bounds.area - a.bounds.area);
}

/** A piece's cutting line: the one the person set or, without that, its biggest closed outline, of the sizes shown. */
export function cuttingLine(layer: paper.Layer): paper.PathItem | null {
  return closedOutlines(layer)[0] ?? null;
}

/** The cutting line when it's marked, so nothing needs to guess whether another line is it. */
export function chosenLine(layer: paper.Layer): paper.Path | null {
  const [first, ...others] = closedOutlines(layer);
  return first?.className === "Path" && [first, ...others].some((s) => s.data?.isCuttingLine) ? (first as paper.Path) : null;
}

/** How far apart two lines' ends can be, with the gap between them still at a corner of the piece. */
export const CORNER_REACH = 40;
/** The narrowest a piece is, in pattern units: lines closer together than this don't have one between them. */
const MIN_WIDTH = 12;

/** Lines that join up end to end, as one closed line. */
const roundOf = (lines: paper.Path[]) =>
  new Engine.paperScope!.Path({ segments: lines.flatMap((line) => line.segments.map((s) => s.clone())), closed: true, insert: false });

/**
 * Whether lines that join up end to end go round a piece, however many there are: something with
 * real width, big next to the gaps allowed at its corners. Not a line drawn twice, or a letter.
 */
function goRoundPiece(lines: paper.Path[]): boolean {
  const length = lines.reduce((sum, line) => sum + line.length, 0);
  return length > CORNER_REACH * 8 && Math.abs(roundOf(lines).area) > MIN_WIDTH * (length / 2);
}

/** A line, with where its ends are and what it's drawn like: read once, as going round a piece asks for them many times. */
interface RingLine {
  source: paper.Path;
  ends: [paper.Point, paper.Point];
  style: string | null;
}

/**
 * How much further away than it is a line of another size counts as, for what comes next after a
 * line on the way round a piece. A line on the same pattern layer comes before any other, as a lot of
 * patterns have a layer for each size. What a line is drawn like is only a hint, as one size's
 * lines can be drawn two ways.
 */
const otherSize = (of: RingLine, line: RingLine) =>
  (line.source.data?.layer === of.source.data?.layer ? 0 : CORNER_REACH) + (line.style === of.style ? 0 : MIN_WIDTH);

/** How close a line comes back to where the one before it started, when it's that line drawn again, in pattern units. */
const SAME_PLACE = 2;

/**
 * Whether `next`, starting where `last` ends, only goes back to where `last` started: the same line drawn again, as
 * some patterns have each line several times, or one beside it. Not when the two go round the piece between them.
 */
function goesBack(last: paper.Path, next: RingLine, flip: boolean): boolean {
  if (next.ends[flip ? 0 : 1].getDistance(last.firstSegment.point) > SAME_PLACE) return false;
  const line = next.source.clone({ insert: false }) as paper.Path;
  if (flip) line.reverse();
  return !goRoundPiece([last, line]);
}

/** How many of a piece's longest lines to go round from, and the least share of the longest's length they are. */
const MOST_STARTS = 6;
const LONG_ENOUGH = 0.5;
/** A piece found from a line that isn't the longest fills at least this share of its box: a sliver between two sizes doesn't. */
const FILLS_BOX = 0.25;

/**
 * The lines that go round a piece, end to end (each turned to run the same way round), from the longest; null if they
 * don't close up. The longest can be one that stops short, such as a size with a piece missing, so then it's the next.
 */
function ringOfLines(lines: paper.Path[]): { source: paper.Path; line: paper.Path }[] | null {
  const longest = [...lines].sort((a, b) => b.length - a.length).slice(0, MOST_STARTS);
  const all = lines.map((source): RingLine => ({ source, ends: [source.firstSegment.point.clone(), source.lastSegment.point.clone()], style: ownStyleKeyOf(source) }));
  for (const first of longest) {
    const ring = first.length >= longest[0].length * LONG_ENOUGH ? ringFrom(all[lines.indexOf(first)], all) : null;
    if (!ring) continue;
    const round = roundOf(ring.map((r) => r.line));
    if (first === longest[0] || Math.abs(round.area) >= round.bounds.area * FILLS_BOX) return ring;
  }
  return null;
}

/** The lines that go round a piece from one of them. */
function ringFrom(first: RingLine, lines: RingLine[]): { source: paper.Path; line: paper.Path }[] | null {
  const ring = [{ source: first.source, line: first.source.clone({ insert: false }) as paper.Path }];
  const used = new Set([first]);
  for (;;) {
    const last = ring[ring.length - 1].line;
    const tail = last.lastSegment.point;
    if (tail.getDistance(first.ends[0]) <= CORNER_REACH) return goRoundPiece(ring.map((r) => r.line)) ? ring : null;
    // The nearest end. A line of the first line's own size wins over another that's about as near: at a corner, the sizes' ends are close together.
    let best: { next: RingLine; flip: boolean } | null = null;
    let bestDist = Infinity;
    for (const next of lines) {
      if (used.has(next)) continue;
      for (const flip of [false, true]) {
        const d = next.ends[flip ? 1 : 0].getDistance(tail);
        if (d > CORNER_REACH) continue;
        const further = d + otherSize(first, next);
        if (further <= bestDist && !goesBack(last, next, flip)) {
          best = { next, flip };
          bestDist = further;
        }
      }
    }
    if (!best) return null;
    used.add(best.next);
    const line = best.next.source.clone({ insert: false }) as paper.Path;
    if (best.flip) line.reverse();
    ring.push({ source: best.next.source, line });
  }
}

/** Where two straight lines meeting at a gap would cross if carried on, or null (a curve, or lines running on, not turning). */
function cornerBetween(a: paper.Path, b: paper.Path): paper.Point | null {
  const end = a.lastSegment;
  const start = b.firstSegment;
  if (!end.handleIn.isZero() || !start.handleOut.isZero()) return null;
  const da = a.getTangentAt(a.length);
  const db = b.getTangentAt(0);
  const cross = da.x * db.y - da.y * db.x;
  if (Math.abs(cross) < 0.2) return null;
  const gap = start.point.subtract(end.point);
  const along = (gap.x * db.y - gap.y * db.x) / cross;
  const meet = end.point.add(da.multiply(along));
  return meet.getDistance(end.point) <= CORNER_REACH * 2 && meet.getDistance(start.point) <= CORNER_REACH * 2 ? meet : null;
}

/**
 * A piece's outline made from its lines where they go round it end to end (a piece drawn as
 * separate lines, or one line, with small gaps at the corners): one closed line, not in the
 * pattern. Lines that turn at a gap are carried on to where they cross; lines that run on are
 * joined straight across. Null if the lines don't go round a piece.
 */
export function joinedOutline(paths: paper.Path[]): { outline: paper.Path; ring: { source: paper.Path; line: paper.Path }[] } | null {
  const scope = Engine.paperScope!;
  const lines = paths.filter((p) => !p.closed && p.length > 20 && !p.data?.isNotch && !p.data?.isGrainline && !isGrainPart(p));
  const copies = copiesAmong(lines);
  const ring = ringOfLines(lines.filter((l) => !copies.has(l)));
  if (!ring) return null;
  // Carry each corner's two lines on to where they cross.
  ring.forEach(({ line }, i) => {
    const next = ring[(i + 1) % ring.length].line;
    const meet = cornerBetween(line, next);
    if (!meet) return;
    line.lastSegment.point = meet;
    next.firstSegment.point = meet.clone();
  });
  const outline = new scope.Path({ insert: false });
  for (const { line } of ring) {
    for (const seg of line.segments) {
      const last = outline.lastSegment;
      if (last && last.point.getDistance(seg.point) < 1e-6) last.handleOut = seg.handleOut.clone();
      else outline.add(new scope.Segment(seg.point, seg.handleIn, seg.handleOut));
    }
  }
  const [head, tail] = [outline.firstSegment, outline.lastSegment];
  if (outline.segments.length > 1 && head.point.getDistance(tail.point) < 1e-6) {
    head.handleIn = tail.handleIn.clone();
    tail.remove();
  }
  outline.closed = true;
  return { outline, ring };
}
