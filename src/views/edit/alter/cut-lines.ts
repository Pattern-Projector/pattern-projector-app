/**
 * Choose cut lines: a piece printed with several places to cut it (a higher or lower leg, a waist
 * for one elastic or another, shorts or pants) is trimmed to the lines picked.
 *
 * The lines are found by findCutOptions (cut-options.ts). Each cuts part of the piece off. Two that
 * would both cut off some of the same part replace each other, so a leg line and a waist line can
 * both be picked, but not two leg lines. Lines that ran the same way to begin with (shorts, capri)
 * are a set: Swap side turns them all over together.
 *
 * On a piece with several sizes, a line is the same one on each of them (cutsOnSizes, cut-sizes.ts), and
 * is picked on them all, hidden ones too. A size it isn't found on is left whole and named, until it's
 * picked there.
 *
 * Lines can be picked to match another piece's (match-cut-lines.ts): the ones that end at the same place
 * on a seam the two share. Where several do, they're shown bolder and none is picked.
 *
 * A line that wasn't found can be drawn (drawn-cuts.ts). The one drawn or picked last has points to shape it by.
 *
 * The piece is left whole while lines are picked, with what's cut off faded, and is trimmed on Apply.
 */
import * as Engine from "@/views/edit/engine";
import { cleanOutline, besideOutlines, fromOutlines } from "@/views/edit/engine/clean-outline";
import { keepPart } from "@/views/edit/engine/clean-up-apply";
import { strokesOfSize, type PieceSizes } from "@/views/edit/engine/size-outlines";
import { lineOf, positionOn, stretchOf } from "@/lib/pattern-geometry/along";
import { cutOffPart, findCutOptions, groupCutOptions, otherSide, runsAlong, trimOutline, type CutOption } from "@/lib/pattern-geometry/cut-options";
import { endsApart, seamEndsOn } from "@/lib/pattern-geometry/cut-match";
import { cutsOnSizes, cutsReplace, type SizedCut, type SizeToCut } from "@/lib/pattern-geometry/cut-sizes";
import { nearestOnPolyline } from "@/lib/pattern-geometry/loops";
import { distanceToPolygon, pointInPolygon, polylineLength, samplePolyline } from "@/lib/pattern-geometry/polygon";
import type { Point2D, Stroke } from "@/lib/pattern-geometry/types";
import type { AlterationDef } from "./registry";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { layerNamed, PX_PER_IN, toPoint } from "./dart-geometry";
import { guideTint, sayNoCuttingLine } from "./draw";
import { drawShapedLine, drawShapeHint, straightPoints, removeSeamPoint, resetShapedLine, shapeLine } from "./add-seam";
import { cutsDrawn, followDrawn, drawnCut, asPatternLine, loadDrawn, saveDrawn, type DrawnCut, type SavedDrawnCut } from "./drawn-cuts";
import { isLengthenLine } from "./printed-lines";
import { isGrainPart, isHiddenSize, piecesOf } from "./utils";

/** A line picked: a point on it, well away from the others, and one on the edge of the part that's kept. */
interface SavedLine {
  on: Point2D;
  keep: Point2D;
}

interface CutLinesSettings {
  /** The lines picked for each size. A piece with one size has one, with no size named. */
  sizes: { size: string | null; lines: SavedLine[] }[];
  /** The lines drawn by hand. */
  drawn?: SavedDrawnCut[];
}

/** How far a saved line can be from where it was (after an earlier step changed) and still be it. */
const SAME_LINE = 4 * PX_PER_IN;
/** A line picked by hand for a size cuts off mostly the same part as the others if this much of the edge it cuts off is in theirs. */
const SAME_PART = 0.5;
/** This near the edge of a part that's cut off is in it, in pattern units. */
const ON_EDGE = 1;
/** A side this short where a line meets the outline is only the gap between them, in pattern units. */
const LONGEST_GAP = 4;
/** What's left of a line that an outline was drawn with is a line of its own from this long. */
const LEAST_LEFT = 12;

/** A line to pick, with the side it cuts off now, on every size. */
interface Line {
  cuts: SizedCut;
  /** The lines with the same number turn over together. */
  set: number;
  /** How it was drawn, if it wasn't on the pattern. It's only among the lines picked, not those found. */
  drawn?: DrawnCut;
}

/** The lines a piece was cut on, to match on another. */
export interface CutsMade {
  sizes: { id: string | null; outline: readonly Point2D[]; strokes: readonly Stroke[] }[];
  cuts: SizedCut[];
}

/** The share of the sizes two lines have to match on. Not all: a corner can be missed on some, and the seam measured past it. */
const ENOUGH_SIZES = 1 / 3;
/** Lines within this of the one that matches best match as well as it does, in inches. */
const AS_NEAR = 1 / 16;
/** Two lines this close all along are one drawn twice, in pattern units. */
const DRAWN_TWICE = PX_PER_IN / 8;

/** The piece as it was, and the lines it can be cut on. */
let piece: PieceSizes | null = null;
/** Each of its sizes, largest first, and the lines found on it. */
let sizes: SizeToCut[] = [];
let lines: Line[] = [];
/** The lines picked, the last one last. */
let chosen: Line[] = [];
/** The line drawn that's being shaped. */
let shaping: Line | null = null;
/** Lines that match another piece's equally well, in groups: one of each is for the person to pick. */
let tied: Line[][] = [];
/** Whether Apply can leave the piece whole: it's a second version, and the first one is cut already. */
let canStayWhole = false;

const outlineOf = (size: number) => sizes[size].loop.points;

/** Gives the lines each size of a piece can be cut on. */
function cutFinder(layer: paper.Layer, found: PieceSizes): (size: number) => CutOption[] {
  const skip = new Set(found.strokes.filter((s) => isGrainPart(found.items.get(s.id)!)).map((s) => s.id));
  const isLengthen = isLengthenLine(layer, found);
  return (size) => {
    const { loop } = found.sizes[size];
    return findCutOptions(strokesOfSize(found, size), loop.points, loop.styleKeys, { unitsPerInch: PX_PER_IN, skip }).filter((o) => !isLengthen(o.points));
  };
}

/** Whether any lines to choose from were found on the piece that's open. */
export const foundCutLines = () => lines.length > 0;

/** What patterns print beside another line to cut on: "Cut here for view A", "Short-length cut line". */
const CUT_HERE_WORDS = /\bcut here\b|length cut line\b|\bcut line for\b|\bcoup(?:er|ez) ici\b|\bhier (?:ab|zu)?schneiden\b|\bcort(?:ar|e) aqu[ií]|\btagliare qui\b|\bhier (?:af)?knippen\b/i;
/** How far a label can be from the line it names, in pattern units. */
const LABEL_REACH = PX_PER_IN / 2;

/** Whether a piece has a line to choose with a "cut here" label by it. A line without one could be anything, a hip line say. */
export function hasLabelledCutLine(layer: paper.Layer): boolean {
  const labels = layer.getItems({ match: (i: paper.Item) => i.className === "PointText" && CUT_HERE_WORDS.test((i as paper.PointText).content) });
  const found = labels.length > 0 ? Engine.pieceSizesOf(layer) : null;
  if (!found) return false;
  const places = labels.flatMap(({ bounds: b }) => [b.topLeft, b.topCenter, b.topRight, b.center, b.bottomLeft, b.bottomCenter, b.bottomRight]);
  const cutsOf = cutFinder(layer, found);
  return found.sizes.some((_, size) => cutsOf(size).some((cut) => places.some((p) => offLine(p, cut.points) <= LABEL_REACH)));
}

const replaces = (a: Line, b: Line) => cutsReplace(a.cuts, b.cuts, sizes, PX_PER_IN);

function readLines(layer: paper.Layer) {
  piece = Engine.pieceSizesOf(layer);
  if (!piece) return;
  const cutsOf = cutFinder(layer, piece);
  sizes = piece.sizes.map(({ loop }, size) => ({ loop, options: cutsOf(size) }));
  lines = cutsOnSizes(sizes, PX_PER_IN).map((cuts, set) => ({ cuts, set }));
  for (const line of lines) {
    const same = new Set(lines.filter((l) => l.set !== line.set && replaces(l, line)).map((l) => l.set));
    for (const l of lines) if (same.has(l.set)) l.set = line.set;
  }
}

function choose(line: Line) {
  // One that's drawn stays when another is moved over it, as it can be moved off again.
  chosen = [...chosen.filter((l) => l !== line && !(replaces(l, line) && !line.drawn)), line];
  if (shaping && !chosen.includes(shaping)) shape(null);
}

/** The lines the piece is cut on: those picked, without one that a line picked or drawn after it takes the place of. */
const cutOn = (): Line[] => chosen.filter((line, i) => !chosen.slice(i + 1).some((after) => replaces(line, after)));

/** Puts the points on a line that's drawn, to shape it, or on none. */
function shape(line: Line | null) {
  shaping = line;
  shapeLine(line?.drawn?.points ?? []);
}

/** Works out where the line being shaped cuts each size now. */
function followShape() {
  if (!shaping?.drawn) return;
  shaping.drawn.points = alterState.seamPoints;
  shaping.cuts = followDrawn(shaping.drawn, sizes);
}

function addDrawn(drawn: DrawnCut): Line {
  const line: Line = { cuts: followDrawn(drawn, sizes), set: -1, drawn };
  chosen = [...chosen, line];
  return line;
}

/** How far in from the piece's sides a new line's ends are, as a share of its width. */
const INSET = 0.15;

/** Draws a line across the piece, to shape. */
export function drawCutLine() {
  const layer = layerNamed(alterState.alteredLayerName);
  if (!piece || !layer) return;
  const box = Engine.getLayerContentBounds(layer);
  if (!box) return;
  // Within the piece, as it carries on to the edges, and where it can be seen.
  const view = Engine.paperScope!.view.bounds.intersect(box);
  const y = view.height > 0 ? view.center.y : box.center.y;
  const drawn = drawnCut(straightPoints([box.left + box.width * INSET, y], [box.right - box.width * INSET, y]));
  shape(addDrawn(drawn));
  drawGuides();
}

export const isShapingCutLine = () => !!shaping;

/** Deletes the point picked on the line being shaped, or, with none picked, the line. */
export function deleteFromCutLine() {
  if (!shaping) return;
  if (alterState.selectedSeamPoint !== null && alterState.seamPoints.length > 2) return removeSeamPoint();
  chosen = chosen.filter((l) => l !== shaping);
  shape(null);
  drawGuides();
}

/** Turns over a line, and those that go the same way. */
function turnOver({ set }: Line) {
  for (const line of lines) if (line.set === set) line.cuts = line.cuts.map((cut, size) => cut && otherSide(cut, outlineOf(size)));
}

export function swapCutSide() {
  const last = shaping ?? chosen[chosen.length - 1];
  if (!last) return;
  if (last.drawn) {
    last.drawn.isTurned = !last.drawn.isTurned;
    last.drawn.isSideChosen = true;
    last.cuts = cutsDrawn(last.drawn, sizes);
  } else turnOver(last);
  choose(last);
  drawGuides();
}

/** Whether two lines are one drawn twice: there's nothing to choose between. */
const isDrawnTwice = (a: Line, b: Line) =>
  a.cuts.some((cut, i) => cut && b.cuts[i]) && a.cuts.every((cut, i) => !cut || !b.cuts[i] || samplePolyline(cut.points, 24).every((p) => offLine(p, b.cuts[i]!.points) <= DRAWN_TWICE));

/** For each line a piece was cut on, the lines here that end at the same place on a seam they share, the nearest first. */
function matching({ sizes: from, cuts }: CutsMade): { line: Line; isTurned: boolean; off: number }[][] {
  if (!piece || lines.length === 0) return [];
  const pairs = from.flatMap(({ id, outline, strokes }, there) => {
    const here = from.length === 1 || piece!.sizes.length === 1 ? 0 : piece!.sizes.findIndex((s) => s.id === id);
    return here < 0 ? [] : [{ there, here, endsThere: seamEndsOn(outline, strokes, PX_PER_IN), endsHere: seamEndsOn(outlineOf(here), strokesOfSize(piece!, here), PX_PER_IN) }];
  });
  return cuts.map((cut) => {
    const found = lines.flatMap((line) => {
      const both = pairs.filter(({ there, here }) => cut[there] && line.cuts[here]);
      const [asIs, turned] = [false, true].map((isTurned) => {
        const offs = both.flatMap(({ there, here, endsThere, endsHere }) => {
          const own = line.cuts[here]!;
          return endsApart(endsThere(cut[there]!), endsHere(isTurned ? otherSide(own, outlineOf(here)) : own)) ?? [];
        });
        return { line, isTurned, on: offs.length, off: offs.sort((a, b) => a - b)[Math.floor(offs.length / 2)] };
      });
      const best = turned.on > asIs.on || (turned.on === asIs.on && turned.off < asIs.off) ? turned : asIs;
      return best.on > 0 && best.on >= both.length * ENOUGH_SIZES ? [best] : [];
    });
    const [best, ...others] = found.sort((a, b) => a.off - b.off);
    return best ? [best, ...others.filter((m) => m.off <= best.off + AS_NEAR && !isDrawnTwice(m.line, best.line))] : [];
  });
}

/** The lines picked, to match on another piece. */
export const cutsMade = (): CutsMade => ({
  sizes: (piece?.sizes ?? []).map(({ id }, size) => ({ id, outline: outlineOf(size), strokes: strokesOfSize(piece!, size) })),
  cuts: cutOn().map((l) => l.cuts),
});

/** How many of the lines another piece was cut on have a match on this one. */
export function matchesOn(layer: paper.Layer, made: CutsMade): number {
  const { visible } = layer;
  layer.visible = true;
  readLines(layer);
  const count = matching(made).filter((m) => m.length > 0).length;
  layer.visible = visible;
  reset();
  return count;
}

/** Picks the lines that match another piece's, and shows the ones to choose between. */
export function pickMatching(made: CutsMade) {
  for (const found of matching(made)) {
    if (found.length === 0) continue;
    if (found[0].isTurned) turnOver(found[0].line);
    if (found.length === 1) choose(found[0].line);
    else tied.push(found.map((m) => m.line));
  }
  drawGuides();
}

/** Whether there are lines that match equally well and none is picked yet. */
export const isMatchTied = () => tied.some((group) => !chosen.some((l) => group.some((g) => g === l || replaces(g, l))));

const offLine = (p: Point2D, line: readonly Point2D[]) => Math.sqrt(nearestOnPolyline(p, line).distSq);

/** How much of the edge a line cuts off on one size is cut off by another line on another. */
function shareInPart(cut: CutOption, size: number, other: CutOption, otherSize: number): number {
  const part = cutOffPart(other, outlineOf(otherSize));
  const places = samplePolyline(stretchOf(lineOf([...outlineOf(size)], true), cut.from, cut.to).points, 24);
  return places.filter((p) => pointInPolygon(p, part) || distanceToPolygon(p, part) <= PX_PER_IN / 2).length / places.length;
}

/**
 * Makes a line that's only on sizes a picked one wasn't found on part of that one, when both cut
 * the same edge. False when there's no such line picked.
 */
function joinPicked(line: Line): boolean {
  for (const picked of [...chosen].reverse()) {
    if (picked === line || picked.drawn || picked.cuts.some((cut, i) => cut && line.cuts[i])) continue;
    const at = line.cuts.findIndex(Boolean);
    // Judged by the nearest size that has the picked one.
    const by = picked.cuts.flatMap((cut, i) => (cut ? [i] : [])).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0];
    const cut = line.cuts[at]!;
    const [asIs, turned] = [cut, otherSide(cut, outlineOf(at))].map((c) => shareInPart(c, at, picked.cuts[by]!, by));
    if (Math.max(asIs, turned) < SAME_PART) continue;
    picked.cuts = picked.cuts.map((own, i) => own ?? (line.cuts[i] && turned > asIs ? otherSide(line.cuts[i], outlineOf(i)) : line.cuts[i]));
    lines = lines.filter((l) => l !== line);
    return true;
  }
  return false;
}

/** The sizes that show, by their places: all of them if none do. */
function shownSizes(): number[] {
  const all = sizes.map((_, i) => i);
  if (!piece || all.length === 1) return all;
  const { items, sizeOf } = piece;
  const shown = all.filter((i) => sizes[i].loop.strokeIds.some((id) => sizeOf(items.get(id)!) === i && !isHiddenSize(items.get(id)!)));
  return shown.length > 0 ? shown : all;
}

/** Picks the line at a point on every size, or lets it go if it's picked. On an outline, lets go of the line that cuts that part off. False if nothing's there. */
export function pickCutLine(pt: Point2D, tolerance: number): boolean {
  if (!piece) return false;
  const shown = shownSizes();
  const edge = shown.map((size) => ({ size, ...positionOn(lineOf(outlineOf(size), true), pt) })).sort((a, b) => a.distance - b.distance)[0];
  const drawn = chosen.filter((l) => l.drawn);
  const nearest = [...lines, ...drawn]
    .flatMap((line) => shown.flatMap((size) => (line.cuts[size] ? [{ line, off: offLine(pt, line.cuts[size].points) }] : [])))
    .sort((a, b) => a.off - b.off)[0];
  if (nearest && nearest.off <= Math.min(tolerance, edge.distance)) {
    if (nearest.line.drawn) shape(nearest.line);
    else if (chosen.includes(nearest.line)) chosen = chosen.filter((l) => l !== nearest.line);
    else if (!joinPicked(nearest.line)) choose(nearest.line);
  } else {
    const { total } = lineOf(outlineOf(edge.size), true);
    const isCutOff = (cut: CutOption | null) => !!cut && [0, total].some((k) => edge.at + k >= cut.from && edge.at + k <= cut.to);
    const cutThere = edge.distance <= tolerance ? cutOn().find((l) => isCutOff(l.cuts[edge.size])) : undefined;
    if (!cutThere) return false;
    chosen = chosen.filter((l) => l !== cutThere);
    if (cutThere === shaping) shape(null);
  }
  drawGuides();
  return true;
}

export const hasCutLinePicked = () => chosen.some((l) => l.cuts.some(Boolean));

/** Lets the piece that's open be kept whole. Lasts until it's applied or cancelled. */
export function allowWholePiece() {
  canStayWhole = true;
}

/** Whether Apply would keep the whole piece: nothing's picked, and nothing has to be. */
export const isKeptWhole = () => canStayWhole && chosen.length === 0;

/** The names of the sizes, smallest first, that a line picked wasn't found on, or that can't be trimmed at all. */
export function sizesNotCut(): string[] {
  if (!piece || chosen.length === 0) return [];
  const without = piece.sizes.filter((_, i) => cutOn().some((l) => !l.cuts[i])).map((s) => s.name);
  return [...without.reverse(), ...piece.unclosed];
}

/** The point of a run that's farthest from other lines. */
function farthestFrom(points: readonly Point2D[], others: readonly (readonly Point2D[])[]): Point2D {
  const room = (p: Point2D) => Math.min(...others.map((l) => offLine(p, l)));
  const { x, y } = samplePolyline(points, 48).map((p) => ({ p, room: room(p) })).reduce((a, b) => (b.room > a.room ? b : a)).p;
  return { x, y };
}

function saveLine(line: Line, size: number): SavedLine[] {
  const cut = line.cuts[size];
  if (!cut) return [];
  const outline = outlineOf(size);
  const round = lineOf(outline, true);
  const others = lines.flatMap((l) => (l !== line && l.cuts[size] ? [l.cuts[size].points] : []));
  return [
    {
      // Not where it meets the outline: the other lines can meet it there too.
      on: farthestFrom(cut.points, [[...outline, outline[0]], ...others]),
      keep: farthestFrom(stretchOf(round, cut.to, cut.from + round.total).points, [cut.points]),
    },
  ];
}

/** Picks a line saved for a size again: the nearest to where it was, cutting off the same side. */
function pickSaved({ on, keep }: SavedLine, size: number) {
  const nearest = lines.flatMap((line) => (line.cuts[size] ? [{ line, cut: line.cuts[size], off: offLine(on, line.cuts[size].points) }] : [])).sort((a, b) => a.off - b.off)[0];
  if (!nearest || nearest.off > SAME_LINE || chosen.includes(nearest.line)) return;
  const { line, cut } = nearest;
  if (joinPicked(line)) return;
  const outline = outlineOf(size);
  const fromCutOff = (o: CutOption) => {
    const part = cutOffPart(o, outline);
    return pointInPolygon(keep, part) ? 0 : distanceToPolygon(keep, part);
  };
  if (fromCutOff(cut) < fromCutOff(otherSide(cut, outline))) turnOver(line);
  // The larger sizes' lines are the ones to go by.
  if (!chosen.some((l) => replaces(l, line))) choose(line);
}

function pickAllSaved(saved: CutLinesSettings) {
  const found = saved.sizes.map((s) => ({ ...s, place: piece!.sizes.findIndex(({ id }) => id === s.size) })).filter((s) => s.place >= 0);
  // The sizes aren't the ones they were: a step before this one made them into one, say.
  for (const { lines: picked, place } of found.length > 0 ? found : saved.sizes.slice(0, 1).map((s) => ({ ...s, place: 0 }))) picked.forEach((l) => pickSaved(l, place));
}

const pathOf = (points: readonly Point2D[], closed = false) => new Engine.paperScope!.Path({ segments: points.map(toPoint), closed, insert: false });

/** The lines to choose from, the edges they'd replace, and the part that's cut off, faded. */
function drawGuides() {
  clearHelpers();
  if (alterState.mode !== "cut_lines") return;
  if (!piece) return void sayNoCuttingLine(null);
  const group = getHelperGroup();
  const shown = shownSizes();
  const add = (path: paper.Path) => {
    path.data = { isHelper: true };
    group.addChild(path);
    return path;
  };
  const stroke = (points: readonly Point2D[], width: number, alpha: number) => {
    const path = add(pathOf(points));
    path.strokeColor = guideTint(alpha);
    path.strokeWidth = width;
    path.strokeScaling = false;
    path.strokeCap = "round";
    path.strokeJoin = "round";
  };
  // Several sizes' lines are close together, so each is drawn thinner.
  const width = shown.length > 1 ? 5 : 9;
  for (const { cuts } of cutOn()) {
    // The largest size's part has the others' in it.
    const size = shown.find((i) => cuts[i]);
    if (size !== undefined) add(pathOf(cutOffPart(cuts[size]!, outlineOf(size)), true)).fillColor = guideTint(0.8, "#ffffff");
  }
  for (const size of shown) {
    const round = lineOf(outlineOf(size), true);
    // The edges once each, where several lines would replace the same one.
    const edges = lines.flatMap(({ cuts }) => (cuts[size] ? [[cuts[size].from, cuts[size].to] as const] : [])).sort((a, b) => b[1] - b[0] - (a[1] - a[0]));
    edges
      .filter(([from, to], i) => !edges.slice(0, i).some(([f, t]) => [-round.total, 0, round.total].some((k) => from + k >= f - 1 && to + k <= t + 1)))
      .forEach(([from, to]) => stroke(stretchOf(round, from, to).points, width, 0.15));
  }
  /** Draws a line on each size that shows, once if it's drawn once for all of them. */
  const strokeLine = ({ cuts }: Line, wide: number, alpha: number) => {
    const drawn = new Set<string>();
    for (const size of shown) {
      const cut = cuts[size];
      const key = cut?.strokeIds.join();
      if (!cut || !key || drawn.has(key)) continue;
      drawn.add(key);
      stroke(cut.points, wide, alpha);
    }
  };
  for (const line of lines) if (!chosen.includes(line)) strokeLine(line, width, isMatchTied() && tied.flat().includes(line) ? 0.75 : 0.4);
  for (const line of chosen) strokeLine(line, shown.length > 1 ? 3 : 5, 1);
  if (!shaping) return;
  drawShapedLine(group);
  drawShapeHint(group);
}

/** The points that say where an item is: along its lines, or the corners of anything else. */
function placesOf(item: paper.Item): Point2D[] {
  const lines = Engine.itemToPolylines(item).filter((l) => l.points.length > 1);
  if (lines.length > 0) return lines.flatMap((l) => [...l.points, ...samplePolyline(l.points, 24)]);
  const { topLeft, topRight, bottomLeft, bottomRight, center } = item.bounds;
  return [topLeft, topRight, bottomLeft, bottomRight, center];
}

/** A line cut wherever it crosses the edge of a part that's cut off, in order along it. */
function cutAt(path: paper.Path, edges: readonly paper.Path[]): paper.Path[] {
  const crossings = () => edges.flatMap((e) => path.getIntersections(e)).sort((a, b) => b.offset - a.offset);
  if (path.closed) {
    const [first] = crossings();
    if (!first) return [path];
    path.splitAt(first.offset);
  }
  const parts: paper.Path[] = [];
  for (const { offset } of crossings()) {
    if (offset < 0.01 || offset > path.length - 0.01) continue;
    const rest = path.splitAt(offset);
    if (rest) parts.unshift(rest);
  }
  return [path, ...parts];
}

/** Takes the letters that are cut off out of printed words, which can be one shape with words that aren't. The hole in a letter stays with it. */
function clearLetters(words: paper.CompoundPath, isGone: (places: readonly Point2D[]) => boolean) {
  const letters = [...words.children];
  const gone = new Set(letters.filter((l) => isGone(placesOf(l))));
  const kept = letters.filter((l) => !gone.has(l));
  for (const letter of gone) if (!kept.some((k) => k.bounds.contains(letter.bounds))) letter.remove();
}

/** What's cut off one size: its outline before, and the parts of it that go. */
interface CutOff {
  outline: readonly Point2D[];
  parts: { points: readonly Point2D[]; edge: paper.Path }[];
}

/** Puts back together the pieces of a line that are still beside each other. */
function joinedAgain(parts: readonly paper.Path[], isKept: (part: paper.Path) => boolean): paper.Path[] {
  const kept: paper.Path[] = [];
  let last: paper.Path | null = null;
  for (const part of parts) {
    if (!isKept(part)) last = null;
    else if (last) last.join(part, 0.01);
    else kept.push((last = part));
  }
  return kept;
}

/**
 * Takes away what's in the parts that are cut off, and the ends of lines that run into them. What's
 * drawn for one size goes by that size. What all the sizes share goes only where every one is cut off.
 */
function clearCutOff(layer: paper.Layer, cutOff: readonly CutOff[], outlines: ReadonlySet<paper.Item>) {
  const inPart = (p: Point2D, { parts }: CutOff) =>
    parts.some(({ points, edge }) => edge.bounds.expand(2 * ON_EDGE).contains(toPoint(p)) && (pointInPolygon(p, points) || distanceToPolygon(p, points) <= ON_EDGE));
  const isOutside = (p: Point2D, { outline }: CutOff) => !pointInPolygon(p, outline) && distanceToPolygon(p, outline) > ON_EDGE;
  const items: paper.Item[] = [];
  piecesOf(layer, items);
  for (const item of items) {
    if (outlines.has(item)) continue;
    const size = piece!.sizeOf(item);
    const by = size === null ? cutOff : cutOff.slice(size, size + 1);
    const edges = by.flatMap((c) => c.parts.map((p) => p.edge));
    if (size === -1 || !edges.some((e) => e.bounds.expand(2 * ON_EDGE).intersects(item.bounds))) continue;
    const isGone = (places: readonly Point2D[]) => places.some((p) => by.some((c) => inPart(p, c))) && places.every((p) => by.every((c) => inPart(p, c) || isOutside(p, c)));
    if (isGone(placesOf(item))) {
      item.remove();
      continue;
    }
    if (item.className === "CompoundPath" && item.fillColor) clearLetters(item as paper.CompoundPath, isGone);
    // A mark or a filled shape stays whole.
    if (!item.strokeColor || item.fillColor || isGrainPart(item) || item.data?.isNotch) continue;
    let isWhole = true;
    const left = Engine.pathsInLayer(item).flatMap((p) =>
      joinedAgain(cutAt(p, edges), (part) => {
        const isKept = !isGone(placesOf(part));
        isWhole &&= isKept;
        return isKept;
      }),
    );
    if (isWhole) continue;
    left.forEach((l) => keepPart(l, item, layer));
    item.remove();
  }
}

/** Where a printed line stops just short of the outline, or runs just past it, there's one corner and not a tiny side. */
function closeGaps(path: paper.Path, cuts: readonly CutOption[], outline: readonly Point2D[]) {
  const round = [...outline, outline[0]];
  for (const end of cuts.flatMap((c) => [c.points[0], c.points[c.points.length - 1]])) {
    const isNear = (s: paper.Segment) => s.point.getDistance(toPoint(end)) <= LONGEST_GAP;
    for (;;) {
      const gap = path.curves.find((c) => c.length <= LONGEST_GAP && isNear(c.segment1) && isNear(c.segment2));
      if (!gap || path.segments.length <= 3) break;
      const { segment1: a, segment2: b } = gap;
      if (offLine(a.point, round) <= offLine(b.point, round)) b.point = a.point.clone();
      b.handleIn = a.handleIn.clone();
      a.remove();
    }
  }
}

/** A size's new outline, drawn like the longest line of the one it replaces and on its layer. Null if it can't be made. */
function newOutline(size: number, cuts: readonly CutOption[]): paper.Path | null {
  const { sizeOf, sizes: named } = piece!;
  const byHand = chosen.flatMap((l) => (l.drawn ? asPatternLine(l.drawn, sizes) : []));
  const strokes = [...piece!.strokes, ...byHand.map((d) => d.stroke)];
  const items = new Map([...piece!.items, ...byHand.map((d) => [d.stroke.id, d.item] as const)]);
  const { loop } = sizes[size];
  const lineIds = new Set([...loop.strokeIds, ...cuts.flatMap((c) => c.strokeIds)]);
  const drawnWith = strokes.filter((s) => lineIds.has(s.id));
  const path = cleanOutline({ ...loop, points: trimOutline(loop.points, cuts), runs: runsAlong(trimOutline(loop.points, cuts), drawnWith, PX_PER_IN) }, items)?.path;
  if (!path) return null;
  closeGaps(path, cuts, loop.points);

  const lengthOf = (id: string) => strokes.find((s) => s.id === id)!.polylines.reduce((sum, l) => sum + polylineLength(l.points, l.closed), 0);
  const own = loop.strokeIds.filter((id) => sizeOf(items.get(id)!) === size);
  const like = items.get([...(own.length > 0 ? own : loop.strokeIds)].sort((a, b) => lengthOf(b) - lengthOf(a))[0])!;
  path.style = like.style;
  if (!(like as paper.Path).closed) path.fillColor = null;
  path.opacity = like.opacity;
  path.visible = like.visible;
  const layerId = named[size].layer ?? like.data?.layer;
  path.data = { ...(loop.strokeIds.some((id) => items.get(id)!.data?.isCuttingLine) ? { isCuttingLine: true } : {}), ...(layerId ? { layer: layerId } : {}), ...(like.data?.splitSource ? { splitSource: like.data.splitSource } : {}) };
  return path;
}

/** Trims every size of the piece to the lines picked. False if none can be. */
function trimPiece(layer: paper.Layer): boolean {
  const picked = cutOn();
  if (!piece || picked.length === 0) return false;
  const { strokes, items } = piece;
  const styleOf = new Map(strokes.map((s) => [s.id, s.styleKey]));
  const isAlike = (a: CutOption, b: CutOption) => styleOf.get(a.strokeIds[0]) === styleOf.get(b.strokeIds[0]);
  const trimmed = sizes.map(({ loop }, size) => {
    const cuts = picked.flatMap((l) => l.cuts[size] ?? []);
    const path = cuts.length > 0 ? newOutline(size, cuts) : null;
    const others = lines.flatMap((l) => l.cuts[size] ?? []);
    // The lines picked go into the new outline, and those they were picked over go.
    const gone = path ? others.filter((o) => cuts.some((c) => c === o || (isAlike(c, o) && groupCutOptions([c, o], loop.points, PX_PER_IN).length === 1))) : [];
    const idsOf = (all: readonly CutOption[]) => all.flatMap((o) => o.strokeIds);
    return { loop, path, cuts: path ? cuts : [], gone, uses: new Set([...loop.strokeIds, ...idsOf(others)]), goes: new Set(path ? [...loop.strokeIds, ...idsOf(gone)] : []) };
  });
  if (!trimmed.some((t) => t.path)) return false;

  // A seam allowance worked out from an old outline, or that was it, doesn't fit the new one.
  const links = new Set(trimmed.flatMap(({ path, loop }) => (path ? loop.strokeIds.map((id) => items.get(id)!.data?.seamLinkId) : [])).filter(Boolean));
  for (const linked of layer.getItems({ match: (i: paper.Item) => links.has(i.data?.seamLinkId) })) Engine.forgetSeamLink(linked);

  // The old outlines and those lines go, but one that sizes share only when it goes on them all. Whatever else they draw stays.
  const fromSizes = new Map<string, ReturnType<typeof fromOutlines>>();
  for (const id of new Set(trimmed.flatMap((t) => [...t.goes]))) {
    const users = trimmed.filter((t) => t.uses.has(id));
    if (!users.every((t) => t.goes.has(id))) continue;
    const key = users.map((t) => trimmed.indexOf(t)).join();
    const from = fromSizes.get(key) ?? fromOutlines(users.flatMap((t) => [pathOf(t.loop.points, true), ...t.gone.map((o) => pathOf(o.points))]));
    fromSizes.set(key, from);
    const item = items.get(id)!;
    const left = besideOutlines(item, from);
    if (!left) continue;
    const isOutline = users.some((t) => t.loop.strokeIds.includes(id));
    for (const part of left) {
      // A line drawn past the piece, for bigger sizes, isn't on this one.
      const isPast = !isOutline && placesOf(part).every((p) => users.every((t) => !pointInPolygon(p, t.loop.points)));
      if (part.length >= LEAST_LEFT && !isPast) keepPart(part, item, layer);
    }
    item.remove();
  }
  const paths = trimmed.flatMap((t) => t.path ?? []);
  layer.addChildren(paths);
  const cutOff = trimmed.map(({ loop, cuts }) => ({
    outline: loop.points,
    parts: cuts.map((c) => cutOffPart(c, loop.points)).map((points) => ({ points, edge: pathOf(points, true) })),
  }));
  clearCutOff(layer, cutOff, new Set(paths));
  return true;
}

function settings(): CutLinesSettings {
  const [drawn, found] = [chosen.flatMap((l) => (l.drawn ? saveDrawn(l.drawn) : [])), chosen.filter((l) => !l.drawn)];
  return {
    sizes: (piece?.sizes ?? []).map(({ id }, size) => ({ size: id, lines: found.flatMap((l) => saveLine(l, size)) })),
    ...(drawn.length > 0 ? { drawn } : {}),
  };
}

function reset() {
  piece = null;
  sizes = [];
  lines = [];
  chosen = [];
  tied = [];
  shaping = null;
  canStayWhole = false;
  resetShapedLine();
}

export const cutLines: AlterationDef<CutLinesSettings> = {
  version: 1,
  start(saved) {
    reset();
    const layer = layerNamed(alterState.alteredLayerName);
    if (layer) readLines(layer);
    if (piece && saved) {
      pickAllSaved(saved);
      const drawn = (saved.drawn ?? []).map((d) => addDrawn(loadDrawn(d)));
      shape(drawn[drawn.length - 1] ?? null);
    }
    drawGuides();
  },
  refresh() {
    followShape();
    drawGuides();
  },
  drawGuides,
  isReady: () => hasCutLinePicked() || isKeptWhole(),
  current: settings,
  finish() {
    const layer = layerNamed(alterState.alteredLayerName);
    const made = settings();
    return layer && trimPiece(layer) ? { pieces: [layer], settings: made } : null;
  },
  reset,
};
