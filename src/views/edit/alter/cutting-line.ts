/**
 * Set cutting line: the way to say which line a piece is cut on when the app can't tell, or took the
 * wrong one. Either a line that's there is chosen with a tap, or one is drawn: a loop of points to
 * drag onto the piece's corners.
 *
 * Between two points on the same printed line, the loop follows that line exactly, curves and all, so
 * mostly the corners are enough. A stretch bent by hand keeps its bend instead.
 *
 * It's the piece's first step, or one after others, so it's done once and later alterations go by it.
 * The line is marked with `isCuttingLine`, which is what everything that looks for a cutting line
 * goes by first (chosenLine in utils.ts). The printed lines it's in place of go to Original lines.
 */
import { ORIGINAL_LINES_LAYER } from "@/lib/pattern-layers";
import * as Engine from "@/views/edit/engine";
import { besideOutlines, fromOutlines } from "@/views/edit/engine/clean-outline";
import { keepPart } from "@/views/edit/engine/clean-up-apply";
import type { AlterationDef } from "./registry";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { layerNamed, linesOf, toPoint, toXY } from "./dart-geometry";
import { t } from "@/lib/i18n";
import { addHaloText, GUIDE_BLUE, GUIDE_WARN, guideTint } from "./draw";
import { closedOutlines, CORNER_REACH, cornerBetween, isGrainPart, isHiddenSize, joinedOutline } from "./utils";
import type { XY } from "./saved-points";
import type { AlterMode } from "./types";

type Way = "choose" | "draw";

/** A point of the loop. `bent`: the stretch after it was bent by hand, so it goes by the handles and not a printed line. */
interface LoopPoint {
  point: paper.Point;
  handleIn: paper.Point;
  handleOut: paper.Point;
  bent: boolean;
}

/** A line to choose: a closed one on the piece, or open lines that go round it. */
interface Choice {
  outline: paper.Path;
  /** The lines on the piece it's made of. */
  sources: paper.Path[];
}

/** Handles are saved as the places they reach, as every saved point is moved with the piece as a place. */
interface SavedLoopPoint {
  at: XY;
  handleIn: XY;
  handleOut: XY;
  bent: boolean;
}

type CuttingLineSettings =
  /** A place on the line, and the middle of the line, to tell it from another that shares that place. */
  | { way: "choose"; on: XY; middle: XY }
  | { way: "draw"; points: SavedLoopPoint[] };

/** Lines this short are marks, not part of a piece's outline. */
const LEAST_LINE = 20;
/** Ends this close are one line going on: a tiled PDF cuts its lines at each page. */
const PAGE_CUT = 2;
/** How far a line can turn at such a cut and still be going on, in degrees. */
const GOES_ON = 20;
/** How sharply a printed line turns to be a corner to settle on, in degrees. */
const CORNER_TURN = 25;
/** A line only runs between two points if it isn't much longer than the straight way there. */
const MOST_DETOUR = 2.5;
/** How far a chosen line can be from where it was saved and still be it, in pattern units. */
const SAME_LINE = 8;

let way: Way = "choose";
/** The line chosen, a place on it, and whether the person chose it (not the app's own guess). */
let choice: (Choice & { on: paper.Point; byHand: boolean }) | null = null;
/** The last tap was on a line that doesn't go all the way round. */
let opensOut = false;
let loop: LoopPoint[] = [];
/** The loop has been shaped, so how to do it isn't shown any more. */
let shaped = false;
let selected: number | null = null;
/** The printed lines the loop can follow, as copies, with those cut at a page joined up. */
let printed: paper.Path[] = [];
/** Where they turn, end or would meet, to settle a point on. */
let corners: paper.Point[] = [];
/** The alteration that couldn't go on without a cutting line, to go back to after. */
let goBackTo: { mode: AlterMode; preset?: string } | null = null;

const original = () => layerNamed(alterState.originalLayerName);
/** Round the copy being altered, as the original is hidden, and hidden pieces have no size. */
const pieceBox = () => {
  const layer = layerNamed(alterState.alteredLayerName);
  return layer && Engine.getLayerContentBounds(layer);
};
const none = () => new Engine.paperScope!.Point(0, 0);

// ---- Choosing a line ----

/** The closed lines of a piece, a compound shape's one by one, hidden sizes' too when `all`. */
function closedLines(layer: paper.Layer, all = false): paper.Path[] {
  const shapes = all
    ? (layer.getItems({ match: (i: paper.Item) => (i.className === "CompoundPath" || (i.className === "Path" && (i as paper.Path).closed)) && i.parent?.className !== "CompoundPath" && !i.data?.isHelper && !i.data?.isNotch && !Engine.isSetAside(i) }) as paper.PathItem[])
    : closedOutlines(layer);
  return shapes.flatMap((s) => (s.className === "CompoundPath" ? (s.children as paper.Path[]).filter((c) => c.closed) : [s as paper.Path])).filter((p) => p.length > LEAST_LINE);
}

const choiceOf = (path: paper.Path): Choice => ({ outline: path, sources: [path] });

/** The open lines that go round the piece with `line`. */
function ringWith(layer: paper.Layer, line: paper.Path): Choice | null {
  const joined = joinedOutline(linesOf(layer), line);
  return joined && { outline: joined.outline, sources: joined.ring.map((r) => r.source) };
}

/** The line the app goes by without being told. */
function guessed(layer: paper.Layer): Choice | null {
  const closed = closedLines(layer).sort((a, b) => b.bounds.area - a.bounds.area)[0];
  const joined = joinedOutline(linesOf(layer));
  if (joined && (!closed || joined.outline.bounds.area > closed.bounds.area)) return { outline: joined.outline, sources: joined.ring.map((r) => r.source) };
  return closed ? choiceOf(closed) : null;
}

/** A saved choice, found again on a piece: the line through that place whose middle is nearest where it was. */
function findChoice(layer: paper.Layer, on: paper.Point, middle: paper.Point): Choice | null {
  const isThere = (p: paper.Path) => p.getNearestPoint(on).getDistance(on) <= SAME_LINE;
  const through = closedLines(layer, true).filter(isThere).map(choiceOf);
  const rings = linesOf(layer).filter((l) => !l.closed && isThere(l)).flatMap((l) => ringWith(layer, l) ?? []);
  const off = (c: Choice) => c.outline.bounds.center.getDistance(middle) + c.outline.getNearestPoint(on).getDistance(on);
  return [...through, ...rings].sort((a, b) => off(a) - off(b))[0] ?? null;
}

/** Chooses the line under a tap. False if there's none that goes round there. */
export function pickCuttingLine(pt: paper.Point, tolerance: number): boolean {
  const layer = original();
  if (!layer || way !== "choose") return false;
  const near = [...closedLines(layer), ...linesOf(layer).filter((l) => !l.closed && l.length > LEAST_LINE)]
    .map((line) => ({ line, on: line.getNearestPoint(pt) }))
    .filter(({ on }) => on.getDistance(pt) <= tolerance)
    .sort((a, b) => a.on.getDistance(pt) - b.on.getDistance(pt));
  opensOut = false;
  for (const { line, on } of near) {
    const picked = line.closed ? choiceOf(line) : ringWith(layer, line);
    if (!picked) continue;
    choice = { ...picked, on, byHand: true };
    drawGuides();
    return true;
  }
  opensOut = near.length > 0;
  drawGuides();
  return opensOut;
}

/** Whether the line tapped last doesn't go round, so it would have to be drawn. */
export const cuttingLineOpen = () => way === "choose" && opensOut;

export const cuttingLineWay = () => way;

export function setCuttingLineWay(next: Way) {
  way = next;
  opensOut = false;
  selected = null;
  if (way === "draw" && loop.length === 0) loop = startingLoop();
  drawGuides();
}

// ---- The printed lines a drawn one follows ----

/** The printed lines, with one cut at each page made one again. */
function wholeLines(lines: paper.Path[]): paper.Path[] {
  const left = new Set(lines.filter((l) => l.length > LEAST_LINE).sort((a, b) => b.length - a.length));
  const out: paper.Path[] = [];
  for (const line of left) {
    left.delete(line);
    const whole = line.clone({ insert: false }) as paper.Path;
    // On from its end, then turned over and on from its other end.
    for (let turn = 0; !whole.closed && turn < 2; turn++) {
      for (let next = nextPart(whole, line, left); next; next = nextPart(whole, line, left)) {
        left.delete(next.source);
        const part = next.source.clone({ insert: false }) as paper.Path;
        if (next.flip) part.reverse();
        whole.join(part, PAGE_CUT);
      }
      whole.reverse();
    }
    out.push(whole);
  }
  return out;
}

/** The line that goes on from where `whole` ends. Only one of the same size. */
function nextPart(whole: paper.Path, like: paper.Path, left: ReadonlySet<paper.Path>): { source: paper.Path; flip: boolean } | null {
  const end = whole.lastSegment?.point;
  const going = whole.getTangentAt(whole.length);
  if (!end || !going) return null;
  for (const source of left) {
    if (source.closed || source.data?.layer !== like.data?.layer) continue;
    for (const flip of [false, true]) {
      if ((flip ? source.lastSegment : source.firstSegment).point.getDistance(end) > PAGE_CUT) continue;
      const on = flip ? source.getTangentAt(source.length)?.multiply(-1) : source.getTangentAt(0);
      if (on && Math.abs(going.getDirectedAngle(on)) <= GOES_ON) return { source, flip };
    }
  }
  return null;
}

/** Where the printed lines turn, and where they end or, for two that stop short of a corner, would meet. */
function cornersOf(lines: readonly paper.Path[]): paper.Point[] {
  const turns = lines.flatMap((l) => {
    const inner = l.closed ? l.segments : l.segments.slice(1, -1);
    return inner.filter((s) => {
      const [before, after] = [s.previous.curve.getTangentAtTime(1), s.curve.getTangentAtTime(0)];
      return Math.abs(before.getDirectedAngle(after)) > CORNER_TURN;
    }).map((s) => s.point.clone());
  });
  const ends = lines.flatMap((line) => (line.closed ? [] : [{ line, at: line.lastSegment.point }, { line: reversed(line), at: line.firstSegment.point }]));
  const met = new Set<(typeof ends)[number]>();
  const meets = ends.flatMap((a, i) =>
    ends.slice(i + 1).flatMap((b) => {
      const gap = a.at.getDistance(b.at);
      if (gap > CORNER_REACH || gap < 0.5) return [];
      const meet = cornerBetween(a.line, reversed(b.line));
      if (!meet) return [];
      met.add(a).add(b);
      return [meet];
    }),
  );
  return [...turns, ...meets, ...ends.filter((e) => !met.has(e)).map((e) => e.at.clone())];
}

function reversed(line: paper.Path): paper.Path {
  const copy = line.clone({ insert: false }) as paper.Path;
  copy.reverse();
  return copy;
}

function readPrinted(layer: paper.Layer) {
  printed = wholeLines(linesOf(layer));
  corners = cornersOf(printed);
}

/** Four points to start from: the piece's own corner nearest each corner of a box round it. */
function startingLoop(): LoopPoint[] {
  const all = printed.flatMap((l) => l.segments.map((s) => s.point));
  const box = pieceBox();
  const outermost = (x: number, y: number) => all.reduce((best, p) => (p.x * x + p.y * y > best.x * x + best.y * y ? p : best));
  const found = all.length > 0 ? [outermost(-1, -1), outermost(1, -1), outermost(1, 1), outermost(-1, 1)] : [];
  const apart = found.length === 4 && found.every((p, i) => found.every((q, j) => i === j || p.getDistance(q) > CORNER_REACH));
  const at = apart ? found : box ? [box.topLeft, box.topRight, box.bottomRight, box.bottomLeft] : [];
  return at.map((p) => ({ point: p.clone(), handleIn: none(), handleOut: none(), bent: false }));
}

/** The stretch of a printed line from `a` to `b`, if one runs between them. */
function printedBetween(a: paper.Point, b: paper.Point): paper.Path | null {
  const straight = a.getDistance(b);
  let best: { line: paper.Path; from: paper.CurveLocation; to: paper.CurveLocation; off: number } | null = null;
  for (const line of printed) {
    if (!line.bounds.expand(2 * CORNER_REACH).contains(a) || !line.bounds.expand(2 * CORNER_REACH).contains(b)) continue;
    const [from, to] = [line.getNearestLocation(a), line.getNearestLocation(b)];
    const [offA, offB] = [from.point.getDistance(a), to.point.getDistance(b)];
    if (offA > CORNER_REACH || offB > CORNER_REACH || (best && offA + offB >= best.off)) continue;
    const between = Math.abs(from.offset - to.offset);
    const along = line.closed ? Math.min(between, line.length - between) : between;
    // It has to run most of the way: not only cross near both points.
    if (along < straight / 2 || along > straight * MOST_DETOUR) continue;
    best = { line, from, to, off: offA + offB };
  }
  return best && cutBetween(best.line, best.from.offset, best.to.offset);
}

/** A copy of part of a line, the shorter way round a closed one, running from one place on it to the other. */
function cutBetween(line: paper.Path, from: number, to: number): paper.Path {
  const part = line.clone({ insert: false }) as paper.Path;
  const len = line.length;
  if (part.closed) {
    // Opened where the stretch starts, so it's the first part or the last.
    part.splitAt(from);
    const ahead = (to - from + len) % len;
    if (ahead <= len / 2) return firstPart(part, ahead);
    part.reverse();
    return firstPart(part, len - ahead);
  }
  if (from <= to) {
    const rest = from > 1e-3 ? (part.splitAt(from) ?? part) : part;
    return firstPart(rest, to - from);
  }
  part.reverse();
  const rest = len - from > 1e-3 ? (part.splitAt(len - from) ?? part) : part;
  return firstPart(rest, from - to);
}

function firstPart(line: paper.Path, length: number): paper.Path {
  if (length < line.length - 1e-3) line.splitAt(length);
  return line;
}

/** The loop's stretch after its `i`th point, from that point to the next. */
function stretchAfter(i: number): paper.Path {
  const scope = Engine.paperScope!;
  const [a, b] = [loop[i], loop[(i + 1) % loop.length]];
  if (a.bent) {
    return new scope.Path({ segments: [new scope.Segment(a.point, undefined, a.handleOut), new scope.Segment(b.point, b.handleIn)], insert: false });
  }
  const line = printedBetween(a.point, b.point);
  if (!line) return new scope.Path({ segments: [a.point, b.point], insert: false });
  // Straight on from where the printed line stops to the points, when they're past its ends.
  if (line.firstSegment.point.getDistance(a.point) < 1) line.firstSegment.point = a.point.clone();
  else line.insert(0, a.point.clone());
  if (line.lastSegment.point.getDistance(b.point) < 1) line.lastSegment.point = b.point.clone();
  else line.add(b.point.clone());
  return line;
}

/** The loop as one closed line, not on the piece. Null until it goes round something. */
function drawnOutline(): paper.Path | null {
  if (loop.length < 3) return null;
  const scope = Engine.paperScope!;
  const outline = new scope.Path({ insert: false });
  loop.forEach((_, i) => {
    for (const s of stretchAfter(i).segments) {
      const last = outline.lastSegment;
      if (last && last.point.getDistance(s.point) < 1e-6) last.handleOut = s.handleOut.clone();
      else outline.add(new scope.Segment(s.point, s.handleIn, s.handleOut));
    }
  });
  if (outline.segments.length > 3 && outline.lastSegment.point.getDistance(outline.firstSegment.point) < 1e-6) {
    outline.firstSegment.handleIn = outline.lastSegment.handleIn.clone();
    outline.lastSegment.remove();
  }
  outline.closed = true;
  return Math.abs(outline.area) > 1 ? outline : null;
}

// ---- Shaping the loop ----

/** What's under a press while drawing: a point of the loop, or the stretch after one. */
export function loopHitAt(pt: paper.Point, tolerance: number): { kind: "point" | "line"; index: number } | null {
  if (way !== "draw") return null;
  const nearest = (far: (i: number) => number) => loop.map((_, i) => ({ i, d: far(i) })).filter(({ d }) => d <= tolerance).sort((a, b) => a.d - b.d)[0];
  const point = nearest((i) => loop[i].point.getDistance(pt));
  if (point) return { kind: "point", index: point.i };
  const line = nearest((i) => stretchAfter(i).getNearestPoint(pt).getDistance(pt));
  return line ? { kind: "line", index: line.i } : null;
}

/** Moves a point of the loop to `pt`, or to a corner or a printed line within `tolerance` of it. */
export function moveLoopPoint(index: number, pt: paper.Point, tolerance: number) {
  const p = loop[index];
  if (!p) return;
  const nearest = (all: paper.Point[]) => all.filter((q) => q.getDistance(pt) <= tolerance).sort((a, b) => a.getDistance(pt) - b.getDistance(pt))[0];
  shaped = true;
  p.point = (nearest(corners) ?? nearest(printed.map((l) => l.getNearestPoint(pt))) ?? pt).clone();
  drawGuides();
}

/** Bends the stretch after a point through `pt`. */
export function bendLoop(index: number, pt: paper.Point) {
  const [a, b] = [loop[index], loop[(index + 1) % loop.length]];
  if (!a || !b) return;
  const flat = new Engine.paperScope!.Path({ segments: [a.point, b.point], insert: false });
  Engine.bendCurveThrough(flat.firstCurve, pt);
  a.handleOut = flat.firstSegment.handleOut.clone();
  b.handleIn = flat.lastSegment.handleIn.clone();
  a.bent = true;
  shaped = true;
  drawGuides();
}

/** Adds a point to the stretch after the `index`th, where `pt` is nearest, and picks it. */
export function addLoopPoint(index: number, pt: paper.Point) {
  const a = loop[index];
  if (!a) return;
  const line = stretchAfter(index);
  const at = line.getNearestLocation(pt);
  const added: LoopPoint = { point: at.point.clone(), handleIn: none(), handleOut: none(), bent: a.bent };
  if (a.bent) {
    const middle = line.divideAt(at);
    if (!middle) return;
    a.handleOut = line.firstSegment.handleOut.clone();
    added.handleIn = middle.handleIn.clone();
    added.handleOut = middle.handleOut.clone();
    loop[(index + 1) % loop.length].handleIn = line.lastSegment.handleIn.clone();
  }
  loop.splice(index + 1, 0, added);
  shaped = true;
  selected = index + 1;
  drawGuides();
}

export const selectedLoopPoint = () => selected;

export function selectLoopPoint(index: number | null) {
  selected = index;
  drawGuides();
}

/** A loop keeps at least three points. */
export const canRemoveLoopPoint = () => alterState.mode === "cutting_line" && way === "draw" && selected !== null && loop.length > 3;

export function removeLoopPoint() {
  if (!canRemoveLoopPoint()) return;
  const before = loop[(selected! + loop.length - 1) % loop.length];
  // The two stretches beside it are one now: it follows a printed line again.
  before.bent = false;
  loop.splice(selected!, 1);
  selected = null;
  drawGuides();
}

// ---- What it shows ----

function drawGuides() {
  if (alterState.mode !== "cutting_line") return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  clearHelpers();
  const group = getHelperGroup();
  const outline = way === "draw" ? drawnOutline() : (choice?.outline.clone({ insert: false }) as paper.Path | undefined);
  if (outline) {
    const line = new scope.Path({ segments: outline.segments, closed: true, insert: false });
    line.strokeColor = new scope.Color(GUIDE_BLUE);
    line.strokeWidth = 3;
    line.strokeScaling = false;
    line.fillColor = guideTint(0.12);
    line.data = { isHelper: true };
    group.addChild(line);
  }
  if (way === "draw") {
    loop.forEach((p, i) => {
      const ring = new scope.Path.Circle(p.point, 6.5 / zoom);
      ring.fillColor = new scope.Color(1, 1, 1, 0.01);
      ring.strokeColor = new scope.Color(GUIDE_BLUE);
      ring.strokeWidth = i === selected ? 4 : 2;
      ring.strokeScaling = false;
      ring.data = { isHelper: true };
      group.addChild(ring);
    });
  }
  drawHint(group, outline?.bounds.center);
  group.bringToFront();
}

/** What to do, in the middle of the piece, until it's been done. */
function drawHint(group: paper.Group, centre: paper.Point | undefined) {
  const at = centre ?? pieceBox()?.center;
  const done = way === "draw" ? shaped : !!choice?.byHand && !opensOut;
  if (!at || done) return;
  const below = new Engine.paperScope!.Point(0, 18 / (Engine.settings?.zoom || 1));
  if (way === "draw") {
    addHaloText(group, at, t("CuttingLine.drawHint"), 13);
    addHaloText(group, at.add(below), t("CuttingLine.drawMore"), 11);
  } else if (opensOut) addHaloText(group, at, t("CuttingLine.open"), 13, GUIDE_WARN);
  else addHaloText(group, at, t("CuttingLine.chooseHint"), 13);
}

// ---- Putting it on the piece ----

/** What tells one line's look from another's, so only lines drawn like the outline's are replaced: another size's can run right beside it. */
const lookOf = (i: paper.Item) => [i.data?.layer ?? "", i.strokeColor?.toCSS(true) ?? "", Math.round((i.strokeWidth || 0) * 10), (i.dashArray?.length ?? 0) > 0].join("|");

/** The line drawn on the piece, in place of `sources`, which go to its old outlines. Drawn like the longest of them. */
function putOn(layer: paper.Layer, path: paper.Path, sources: paper.Item[], like: paper.Path | undefined) {
  if (like) {
    // A compound shape's own look is what its lines are drawn with.
    path.style = (like.parent?.className === "CompoundPath" ? like.parent : like).style;
    path.opacity = like.opacity;
  } else {
    path.strokeColor = new Engine.paperScope!.Color("#000000");
    path.strokeWidth = 1;
    path.strokeScaling = false;
  }
  path.fillColor = null;
  const { layer: sizeLayer, splitSource } = (like?.parent?.className === "CompoundPath" ? like.parent : like)?.data ?? {};
  path.data = { ...(sizeLayer ? { layer: sizeLayer } : {}), ...(splitSource ? { splitSource } : {}), isCuttingLine: true };
  path.selected = false;
  if (sources.length > 0) {
    // Those kept already come first: they aren't brought over once the piece has some.
    Engine.bringOriginalLines(original(), layer);
    Engine.addOriginalLinesLayer();
    const hidden = !Engine.settings.patternLayers?.find((l) => l.id === ORIGINAL_LINES_LAYER)?.visible;
    const old = sources.map((s) => {
      s.remove();
      if (hidden) s.visible = false;
      return s;
    });
    Engine.keepOriginalLines(layer, old);
  }
  layer.addChild(path);
}

/** The line chosen, marked where it is, or made one line if it's several. */
function placeChoice(layer: paper.Layer): boolean {
  const there = choice && findChoice(layer, choice.on, choice.outline.bounds.center);
  if (!there) return false;
  const [first] = there.sources;
  if (there.sources.length === 1 && first.closed && first.parent?.className !== "CompoundPath") {
    first.data = { ...first.data, isCuttingLine: true };
    return true;
  }
  const like = [...there.sources].sort((a, b) => b.length - a.length)[0];
  const path = there.outline.clone({ insert: false }) as paper.Path;
  // One line of a compound shape: the rest of the shape stays.
  const inShape = first.parent?.className === "CompoundPath";
  putOn(layer, path, inShape ? [] : there.sources, like);
  if (inShape) first.remove();
  return true;
}

/** The loop drawn, in place of the printed lines it runs along. */
function placeDrawn(layer: paper.Layer): boolean {
  const path = drawnOutline();
  if (!path) return false;
  const from = fromOutlines([path]);
  const beside = (layer.getItems({
    match: (i: paper.Item) =>
      (i.className === "CompoundPath" || i.className === "Path") && i.parent?.className !== "CompoundPath" && !i.fillColor && !!i.strokeColor && !i.data?.isHelper && !i.data?.isNotch && !i.parent?.data?.isNotch && !isGrainPart(i) && !isHiddenSize(i),
  }) as paper.PathItem[]).flatMap((item) => {
    const left = besideOutlines(item, from, true);
    return left ? [{ item, left }] : [];
  });
  const lengthOn = (b: (typeof beside)[number]) => (b.item as paper.Path).length - b.left.reduce((sum, l) => sum + l.length, 0);
  // Drawn in most of it: that's the size this is for. Another size's lines stay as they are.
  const byLook = new Map<string, number>();
  for (const b of beside) byLook.set(lookOf(b.item), (byLook.get(lookOf(b.item)) ?? 0) + lengthOn(b));
  const look = [...byLook].sort((a, b) => b[1] - a[1])[0]?.[0];
  const replaced = beside.filter((b) => lookOf(b.item) === look).sort((a, b) => lengthOn(b) - lengthOn(a));
  for (const { item, left } of replaced) for (const part of left) keepPart(part, item, layer);
  putOn(layer, path, replaced.map((r) => r.item), (replaced[0]?.item ?? longestLine(layer)) as paper.Path | undefined);
  return true;
}

const longestLine = (layer: paper.Layer) => linesOf(layer).sort((a, b) => b.length - a.length)[0];

function currentSettings(): CuttingLineSettings | null {
  if (way === "draw") {
    return {
      way,
      points: loop.map((p) => ({ at: toXY(p.point), handleIn: toXY(p.point.add(p.handleIn)), handleOut: toXY(p.point.add(p.handleOut)), bent: p.bent })),
    };
  }
  return choice && { way, on: toXY(choice.on), middle: toXY(choice.outline.bounds.center) };
}

const isReady = () => (way === "draw" ? !!drawnOutline() : !!choice?.byHand);

// ---- Going back to what needed it ----

/** Says what to start again once the line's set: the alteration that couldn't find it. */
export function goBackAfterCuttingLine(mode: AlterMode, preset?: string) {
  goBackTo = { mode, preset };
}

export function takeGoBack(): typeof goBackTo {
  const was = goBackTo;
  goBackTo = null;
  return was;
}

export const cuttingLineDef: AlterationDef<CuttingLineSettings> = {
  version: 1,
  start(saved) {
    const layer = original();
    if (!layer) return;
    readPrinted(layer);
    if (saved?.way === "draw") {
      way = "draw";
      shaped = true;
      loop = saved.points.map((p) => {
        const point = toPoint(p.at);
        return { point, handleIn: toPoint(p.handleIn).subtract(point), handleOut: toPoint(p.handleOut).subtract(point), bent: p.bent };
      });
    } else if (saved) {
      way = "choose";
      const on = toPoint(saved.on);
      const there = findChoice(layer, on, toPoint(saved.middle));
      choice = there && { ...there, on, byHand: true };
    } else {
      const guess = guessed(layer);
      choice = guess && { ...guess, on: guess.outline.firstSegment.point.clone(), byHand: false };
      // Nothing to choose: straight to drawing it.
      way = guess ? "choose" : "draw";
      if (way === "draw") loop = startingLoop();
    }
    drawGuides();
  },
  refresh: drawGuides,
  drawGuides,
  isReady,
  current: currentSettings,
  finish() {
    const layer = layerNamed(alterState.alteredLayerName);
    const settings = currentSettings();
    if (!layer || !settings || !isReady()) return null;
    if (!(way === "draw" ? placeDrawn(layer) : placeChoice(layer))) return null;
    return { pieces: [layer], settings };
  },
  reset() {
    way = "choose";
    choice = null;
    opensOut = false;
    loop = [];
    shaped = false;
    selected = null;
    printed = [];
    corners = [];
    goBackTo = null;
  },
};
