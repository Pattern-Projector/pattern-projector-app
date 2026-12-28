/**
 * Keeps measurements on the piece they measure. Each is remembered by the line it's on and how far
 * along it is (see follow.ts), so when the piece is moved, reshaped or altered it's found again on
 * the line as it is now. A measurement along a line is on that line. Each end of one straight across
 * is on the piece's line nearest it, that far off it, so the two can be on different pieces.
 *
 * Where it's drawn is worked out as it's needed (`placed`). It's only written down when the pattern
 * is (`settleMeasurements`), so a measurement that followed a change is part of the same step.
 */
import { paperScope, settings, type EditGuideline } from "../state";
import { alterationOriginalName } from "../layers";
import { sizeStyles } from "../size-outlines";
import { collectLeafItems, itemToPolylines } from "../piece-detect";
import { DEFAULT_MATCH_OPTIONS, scaleMatchOptions } from "@/lib/pattern-geometry/match-sizes";
import { DEFAULT_CHAIN_OPTIONS, joinerOf, lineOf, pointOn, positionOn, stretchOf, type AlongLine, type Line } from "@/lib/pattern-geometry/along";
import { directionAlong, followLine, sameLine, shapeOf, type Followed, type LineShape } from "@/lib/pattern-geometry/follow";
import { polylineLength } from "@/lib/pattern-geometry/polygon";
import type { Point2D } from "@/lib/pattern-geometry/types";

/** The line a measurement's on, to find it again. */
export interface MeasuredLine {
  /** The piece it's on, and the piece that was made from by an alteration, if it was. */
  piece: string;
  original?: string;
  /** The first of the piece's paths that it's drawn as, and what that looks like. */
  nth: number;
  key: string | null;
  shape: LineShape;
}

/** An end of a measurement straight across: how far along the line, and how far from there (along it, then to its side). */
export interface MeasuredEnd {
  line: MeasuredLine;
  at: number;
  off: Point2D;
}

/** Where a measurement is now. */
interface Placed {
  gl: EditGuideline;
  /** Its line's gone, so it's as it last was. */
  lost: boolean;
  /** Its piece is put away, or gone. */
  hidden: boolean;
}

interface OpenAlteration {
  /** The copies being altered. */
  working: (string | null)[];
  /** The pieces they stand in for. */
  of: (string | null)[];
  /** It cuts the piece in two. */
  cuts: boolean;
}

let openAlteration: () => OpenAlteration | null = () => null;

/** Says how to find what's being altered (the engine doesn't know about alterations). */
export function setMeasuredAlteration(fn: () => OpenAlteration | null) {
  openAlteration = fn;
}

const CORNERS = scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72);
/** A measurement this near a line, in pattern units, is on it. */
const ON_LINE = 1.5;
/** A piece's lines at least this share of its longest are ones an end inside it can be placed from: not a notch or a mark. */
const MAIN_LINE = 0.25;
/** A line that's changed by more than this share of its length might be another line: a piece cut in two has the old one's parts. */
const DOUBTFUL = 0.35;
/** The same for a piece that's been cut in two: its parts can be a lot like it. */
const DOUBTFUL_CUT = 0.05;
/** What a line that looks different is marked down by, as a share of its length, against one that looks the same. */
const OTHER_LOOK = 0.15;
/** The most lines looked at for the one that was measured, the nearest in length. */
const MOST_LOOKED_AT = 200;

/** A piece's (or with none, every piece's) lines that can be measured, and its notches: not its grainlines, seam allowances or the app's helpers. */
export function patternLines(piece?: paper.Layer): paper.Item[] {
  const leaves: paper.Item[] = [];
  for (const layer of piece ? [piece] : shownPieces()) collectLeafItems(layer, leaves);
  return leaves.filter((item) => {
    const d = item.data || {};
    return (item.className === "Path" || item.className === "CompoundPath") && !d.isGrainline && !d.isSeamAllowance && !d.isArrowHead && !d.isCenterLine && !d.isMirrorLine;
  });
}

function shownPieces(): paper.Layer[] {
  return paperScope!.project.layers.filter((l) => l.name !== "Background" && !l.data?.isHelper && l.visible !== false);
}

/** How bold a line's drawn: its width, more for a darker colour, less for a fainter one. */
function weightOf(item: paper.Item): number {
  const c = item.strokeColor;
  if (!c) return 0;
  const lightness = c.type === "rgb" || c.type === "gray" || c.type === "hsb" || c.type === "hsl" ? c.convert("gray").gray : 0;
  return (item.strokeWidth || 1) * (1 - 0.8 * lightness) * (item.opacity ?? 1) * (c.alpha ?? 1);
}

/** Lines as the measure along them sees them, flattened, each with its size: its layer and its look (sizes nested in one layer are told apart by their dashes). */
export function alongLines(items: paper.Item[] = patternLines()): AlongLine[] {
  const out: AlongLine[] = [];
  const styleOf = sizeStyles();
  for (const item of items) {
    // A shape that's only filled (the page, a filled mark) isn't a line to measure.
    const weight = weightOf(item);
    if (weight === 0) continue;
    const key = `${item.data?.layer ?? ""}|${styleOf(item) ?? ""}`;
    for (const { points, closed } of itemToPolylines(item)) out.push({ points, closed, key, weight });
  }
  return out;
}

// A piece's lines.

type WholeLine = Line & { used: Set<number> };

interface PieceLines {
  layer: paper.Layer;
  /** Changes when any of the lines does. */
  print: string;
  paths: AlongLine[];
  /** The line a path's part of. */
  whole: (nth: number) => WholeLine;
  /** Every line, each once, by its first path. */
  all: () => { nth: number; line: WholeLine }[];
}

const linesCache = new WeakMap<paper.Layer, PieceLines>();

/** Stands for the lines' shapes. From what paper.js keeps worked out for each path, so it's quick while nothing changes. */
function printOf(items: paper.Item[]): string {
  let hash = items.length;
  const add = (n: number) => (hash = (Math.imul(hash, 31) + Math.round(n * 1000)) | 0);
  for (const item of items) {
    const { x, y, width, height } = item.bounds;
    [x, y, width, height].forEach(add);
    const path = item as paper.Path;
    add(path.length || 0);
    for (const seg of [path.firstSegment, path.lastSegment]) {
      if (!seg) continue;
      add(seg.point.x);
      add(seg.point.y);
    }
  }
  return `${items.length}:${hash}`;
}

/** The pieces looked at so far, while several measurements are placed and nothing changes: each is looked at once. */
let lookedAt: Map<paper.Layer, PieceLines> | null = null;

function lookingOnce<T>(fn: () => T): T {
  if (lookedAt) return fn();
  lookedAt = new Map();
  try {
    return fn();
  } finally {
    lookedAt = null;
  }
}

function linesOf(layer: paper.Layer): PieceLines {
  const lines = lookedAt?.get(layer) ?? readLines(layer);
  lookedAt?.set(layer, lines);
  return lines;
}

function readLines(layer: paper.Layer): PieceLines {
  const items = patternLines(layer);
  const print = printOf(items);
  const known = linesCache.get(layer);
  if (known?.print === print) return known;
  const paths = alongLines(items);
  const { joinFrom } = joinerOf(paths, { ...DEFAULT_CHAIN_OPTIONS, corners: CORNERS });
  const joined = new Map<number, WholeLine>();
  const whole = (nth: number) => {
    if (!joined.has(nth)) joined.set(nth, joinFrom(nth));
    return joined.get(nth)!;
  };
  let every: { nth: number; line: WholeLine }[] | null = null;
  const all = () => {
    if (every) return every;
    const seen = new Set<number>();
    every = [];
    paths.forEach((path, nth) => {
      if (seen.has(nth) || path.points.length < 2) return;
      const line = whole(nth);
      for (const i of line.used) seen.add(i);
      if (line.total > 0) every!.push({ nth, line });
    });
    return every;
  };
  const lines: PieceLines = { layer, print, paths, whole, all };
  linesCache.set(layer, lines);
  return lines;
}

const shapes = new WeakMap<Line, LineShape>();

function shapeOfLine(line: Line): LineShape {
  let shape = shapes.get(line);
  if (!shape) shapes.set(line, (shape = shapeOf(line, CORNERS)));
  return shape;
}

/** A line of a piece, found. */
interface FoundLine {
  lines: PieceLines;
  nth: number;
  line: WholeLine;
}

/** The line that every one of `points` is on, in the pieces given: of several, the one they're nearest, then the boldest, then the longest. */
function lineUnder(points: Point2D[], pieces: paper.Layer[]): FoundLine | null {
  let best: { found: FoundLine; off: number; weight: number } | null = null;
  for (const layer of pieces) {
    if (!layer.bounds.expand(2 * ON_LINE).contains(new paperScope!.Point(points[0].x, points[0].y))) continue;
    const lines = linesOf(layer);
    for (const { nth, line } of lines.all()) {
      let off = 0;
      for (const p of points) {
        off = Math.max(off, positionOn(line, p).distance);
        if (off > ON_LINE) break;
      }
      if (off > ON_LINE) continue;
      const weight = lines.paths[nth].weight ?? 1;
      const better = !best || off < best.off - 0.25 || (off < best.off + 0.25 && (weight > best.weight || (weight === best.weight && line.total > best.found.line.total)));
      if (better) best = { found: { lines, nth, line }, off, weight };
    }
  }
  return best && best.found;
}

// Putting a measurement on the piece's lines.

function refOf({ lines, nth, line }: FoundLine): MeasuredLine {
  const original = alterationOriginalName(lines.layer);
  return { piece: lines.layer.name, ...(original ? { original } : {}), nth, key: lines.paths[nth].key, shape: shapeOfLine(line) };
}

/** Points spread along a measured stretch, to see which line it's on. */
function samplesOf(along: Point2D[]): Point2D[] {
  const step = Math.max(1, Math.floor(along.length / 12));
  return along.filter((_, i) => i % step === 0 || i === along.length - 1);
}

/** Where along a line a stretch of it starts and ends, the way round it goes. */
function stretchOn(line: Line, along: Point2D[]): [number, number] {
  const from = positionOn(line, along[0]).at;
  const end = positionOn(line, along[along.length - 1]).at;
  const length = polylineLength(along);
  const middle = pointOn(lineOf(along, false), length / 2);
  const off = (to: number) => {
    const m = pointOn(line, (from + to) / 2);
    return Math.abs(Math.abs(to - from) - length) + Math.hypot(m.x - middle.x, m.y - middle.y);
  };
  const ways = line.closed ? [-1, 0, 1].map((k) => end + k * line.total) : [end];
  return [from, ways.reduce((a, b) => (off(b) < off(a) ? b : a))];
}

/** The end `p` of a measurement as it's kept from a line: how far along it, and how far off. */
function endOn(found: FoundLine, p: Point2D): MeasuredEnd {
  const { at } = positionOn(found.line, p);
  const q = pointOn(found.line, at);
  const d = directionAlong(found.line, at, 1);
  const [x, y] = [p.x - q.x, p.y - q.y];
  return { line: refOf(found), at, off: { x: x * d.x + y * d.y, y: y * d.x - x * d.y } };
}

/** The line to keep an end from: the one it's on, or the nearest main line of the piece it's in (`beside`, if it's in none). */
function lineForEnd(p: Point2D, beside: paper.Layer | null): FoundLine | null {
  const on = lineUnder([p], shownPieces());
  if (on) return on;
  const at = new paperScope!.Point(p.x, p.y);
  const inside = shownPieces()
    .filter((l) => l.bounds.contains(at))
    .sort((a, b) => a.bounds.area - b.bounds.area)[0];
  const layer = inside ?? beside;
  if (!layer) return null;
  const lines = linesOf(layer);
  const all = lines.all();
  const longest = Math.max(0, ...all.map((l) => l.line.total));
  let best: { nth: number; line: WholeLine; d: number } | null = null;
  for (const { nth, line } of all) {
    if (line.total < longest * MAIN_LINE) continue;
    const d = positionOn(line, p).distance;
    if (!best || d < best.d) best = { nth, line, d };
  }
  return best && { lines, nth: best.nth, line: best.line };
}

/** The measurement put on the lines it's drawn on now (`along`, if that's known already). As it is, if it's on none. */
function attached(gl: EditGuideline, along?: FoundLine): EditGuideline {
  // Not one this app wrote.
  if (!Array.isArray(gl.points)) return gl;
  const { line: _line, ends: _ends, ...rest } = gl;
  if (gl.along) {
    const found = along ?? lineUnder(samplesOf(gl.along), shownPieces());
    if (!found) return rest;
    const [from, to] = stretchOn(found.line, gl.along);
    return { ...rest, line: { ...refOf(found), from, to } };
  }
  const [a, b] = gl.points.map((p) => lineForEnd(p, null));
  const [c, d] = [a ?? (b && lineForEnd(gl.points[0], b.lines.layer)), b ?? (a && lineForEnd(gl.points[1], a.lines.layer))];
  return c && d ? { ...rest, ends: [endOn(c, gl.points[0]), endOn(d, gl.points[1])] } : rest;
}

// Finding it again.

/** The pieces a line could be on now: its own, or what's shown in its place (altered, or as it was before). None if it's put away. */
function piecesFor({ piece, original }: MeasuredLine): paper.Layer[] {
  const shown = shownPieces();
  const own = shown.find((l) => l.name === piece);
  if (own) return [own];
  const names = new Set([piece, original]);
  const open = openAlteration();
  if (open?.of.some((name) => name && names.has(name))) {
    const working = shown.filter((l) => open.working.includes(l.name));
    if (working.length > 0) return working;
  }
  const made = shown.filter((l) => {
    const from = alterationOriginalName(l);
    return from !== null && names.has(from);
  });
  return made.length > 0 ? made : shown.filter((l) => l.name === original);
}

interface Again {
  found: FoundLine;
  followed: Followed;
  /** It's just where it was. */
  same: boolean;
}

/** The line that was measured, as it is on one of `pieces`: the one in its place among the piece's lines if that's it, or the one most like it. */
function findAgain(ref: MeasuredLine, pieces: paper.Layer[]): Again | null {
  let best: (Again & { score: number }) | null = null;
  const { total } = ref.shape;
  const look = (lines: PieceLines, nth: number, line: WholeLine) => {
    const shape = shapeOfLine(line);
    const followed = followLine(ref.shape, shape);
    if (!followed) return;
    const score = followed.cost + (lines.paths[nth].key === ref.key ? 0 : OTHER_LOOK * total);
    if (!best || score < best.score) best = { found: { lines, nth, line }, followed, same: sameLine(ref.shape, shape), score };
  };
  const doubtful = () => !best || best.score > DOUBTFUL * total;
  for (const layer of pieces) {
    const lines = linesOf(layer);
    if (ref.nth < lines.paths.length && lines.paths[ref.nth].points.length > 1) look(lines, ref.nth, lines.whole(ref.nth));
  }
  if (doubtful()) {
    const off = (line: Line) => Math.abs(line.total - total);
    for (const layer of pieces) {
      const lines = linesOf(layer);
      const near = lines.all().filter(({ line }) => line.total > total * 0.3 && line.total < total * 3);
      for (const { nth, line } of near.sort((a, b) => off(a.line) - off(b.line)).slice(0, MOST_LOOKED_AT)) look(lines, nth, line);
    }
  }
  return best;
}

const againCache = new WeakMap<MeasuredLine, { from: string; again: Again | null }>();

/** As findAgain, worked out again only when the pieces have changed. */
function findCached(ref: MeasuredLine, pieces: paper.Layer[]): Again | null {
  const from = pieces.map((l) => `${l.id}:${linesOf(l).print}`).join();
  const known = againCache.get(ref);
  if (known?.from === from) return known.again;
  const again = findAgain(ref, pieces);
  againCache.set(ref, { from, again });
  return again;
}

const isDoubtful = (ref: MeasuredLine, again: Again | null, cut: boolean) => !again || again.followed.cost > (cut ? DOUBTFUL_CUT : DOUBTFUL) * ref.shape.total;

/** Whether what stands in for a line's piece is the parts it's been cut into. */
function isCut(pieces: paper.Layer[]): boolean {
  const open = openAlteration();
  if (open?.cuts && pieces.some((l) => open.working.includes(l.name))) return true;
  return pieces.length > 1 && pieces.every((l) => l.data?.alterationRecord?.type === "add_seam");
}

const asPoint = (p: Point2D): Point2D => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });

const lengthOf = (gl: EditGuideline) => {
  const [a, b] = gl.points;
  return ((gl.along ? polylineLength(gl.along) : Math.hypot(b.x - a.x, b.y - a.y)) / (gl.unit === "in" ? 96 : 96 / 2.54)).toFixed(2);
};

/** Puts a line's stretch and ends in a measurement along it. */
export function setAlong(gl: EditGuideline, points: Point2D[]) {
  gl.along = points.map(asPoint);
  gl.points = [asPoint(points[0]), asPoint(points[points.length - 1])];
}

/** Whether a stretch that was on `was` is on `now` just as it was, from the same corners if it went between corners. */
function keepsCorners(was: LineShape, now: LineShape, ends: Point2D[]): boolean {
  const near = (shape: LineShape, p: Point2D) => shape.corners.some((c) => Math.hypot(c.x - p.x, c.y - p.y) <= ON_LINE);
  return ends.every((p) => !near(was, p) || near(now, p));
}

/** Where the measurement is now, and the line it's along when that's been found. */
function place(gl: EditGuideline): Placed & { along?: FoundLine; moved: boolean } {
  const as = (state: Partial<Placed> = {}) => ({ gl, lost: false, hidden: false, moved: false, ...state });
  const refs = gl.line ? [gl.line] : (gl.ends?.map((end) => end.line) ?? []);
  if (refs.length === 0) return as();
  const pieces = refs.map(piecesFor);
  if (pieces.some((p) => p.length === 0)) {
    // Its piece has another name now, or its lines are in another piece: it's on them still, where it was.
    const again = refs.map((ref) => findCached(ref, shownPieces()));
    return again.every((a) => a?.same) ? { ...as(), moved: true } : as({ hidden: true });
  }

  if (gl.line && gl.along) {
    const ref = gl.line;
    const again = findCached(ref, pieces[0]);
    if (again?.same) return as();
    const cut = isCut(pieces[0]);
    if (isDoubtful(ref, again, cut)) {
      const here = lineUnder(samplesOf(gl.along), pieces[0]);
      if (here && keepsCorners(ref.shape, shapeOfLine(here.line), gl.points)) return { ...as(), along: here, moved: true };
      if (cut) return as({ lost: true });
    }
    if (!again) return as({ lost: true });
    const { followed, found } = again;
    const stretch = stretchOf(found.line, followed.place(ref.from), followed.place(ref.to));
    if (stretch.length < 0.5) return as({ lost: true });
    const next = { ...gl };
    setAlong(next, stretch.points);
    next.distance = lengthOf(next);
    return { ...as({ gl: next }), along: found, moved: true };
  }

  const ends = gl.ends!;
  let lost = false;
  let moved = false;
  const points = ends.map(({ line: ref, at, off }, i) => {
    const was = gl.points[i];
    const again = findCached(ref, pieces[i]);
    if (again?.same) return was;
    moved = true;
    const cut = isCut(pieces[i]);
    if (isDoubtful(ref, again, cut)) {
      // It's still on the piece, or in one of its parts.
      if (lineUnder([was], pieces[i])) return was;
      if (cut && pieces[i].some((l) => l.bounds.contains(new paperScope!.Point(was.x, was.y)))) return was;
    }
    if (!again) {
      lost = true;
      return was;
    }
    const { followed, found } = again;
    if (followed.moved) return asPoint(followed.moved(was));
    const s = followed.place(at);
    const q = pointOn(found.line, s);
    const d = directionAlong(found.line, s, followed.way);
    const side = followed.mirrored ? -off.y : off.y;
    return asPoint({ x: q.x + d.x * off.x - d.y * side, y: q.y + d.y * off.x + d.x * side });
  }) as [Point2D, Point2D];
  if (lost) return as({ lost });
  if (!moved) return as();
  const next = { ...gl, points };
  next.distance = lengthOf(next);
  return { ...as({ gl: next }), moved };
}

/** Where each measurement is now, on the pattern as it is. */
export function placed(): Placed[] {
  return lookingOnce(() => settings.guidelines.map(place));
}

/** Whether a measurement's piece is put away or gone, so it doesn't show. */
export function isPutAway(gl: EditGuideline): boolean {
  return (gl.line || gl.ends) !== undefined && place(gl).hidden;
}

/** Takes a measurement off its line, when an end of it is moved: it's put on again when the pattern's saved. */
export function detach(gl: EditGuideline) {
  delete gl.line;
  delete gl.ends;
}

/**
 * Writes down where the measurements are now, on the lines as they are now. With an alteration open
 * the pattern isn't what it'll be, so it's left till it's `finished`.
 */
export function settleMeasurements(finished = false) {
  if (!paperScope?.project || settings.guidelines.length === 0 || (!finished && openAlteration())) return;
  let changed = false;
  const settle = (gl: EditGuideline) => {
    const now = place(gl);
    if (now.lost || now.hidden || (!now.moved && (gl.line || gl.ends))) return gl;
    const put = attached(now.gl, now.along);
    if (!put.line && !put.ends && !now.moved) return gl;
    changed = true;
    return put;
  };
  const next = lookingOnce(() => settings.guidelines.map(settle));
  if (changed) settings.guidelines = next;
}
