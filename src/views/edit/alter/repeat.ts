/**
 * Repeating a step on another piece, to match it there: a lengthen on the back like the front's, say.
 * Offered for lengthen or shorten and blend between sizes, which have to match where pieces are sewn.
 * It starts the same alteration with the same settings, its points put in the same places on the
 * other piece, to check, move and apply. The two are separate from then on.
 *
 * The same place is as far up from the piece's bottom edge and as far across its width, or the
 * mirror of that when the two pieces face opposite ways (a front and back drawn side seam to side seam).
 * For a lengthen or shorten, up is along the piece's grainline, so a piece drawn on its side works
 * the same as one standing up. A lengthen on a printed lengthen or shorten line goes on the other
 * piece's matching printed line, and its cut always reaches across the piece.
 */
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import type { SavedAlteration, SlashSettings } from "./types";
import { alterState } from "./state";
import { alterationDef, settingsOf } from "./registry";
import { layerNamed } from "./dart-geometry";
import { cuttingLine, findCentreFrontSide, isGrainPart, isHiddenSize, joinedOutline, resetAlteredLayer } from "./utils";
import { hasPoints, withPoints, type XY } from "./saved-points";
import { alterationSteps } from "./steps";

/** Where a point on one piece goes on another. */
interface Placing {
  to: (p: XY) => XY;
  mirrored: boolean;
}

/**
 * A piece turned by `turn` degrees (about the origin), with its outline's edges and the side its
 * centre is on as turned. Up is towards the top of the turned piece.
 */
interface Frame {
  turn: number;
  bounds: paper.Rectangle;
  centre: "left" | "right" | null;
}

/** A printed lengthen or shorten line, or a pair of them, as how far down the grain frame its top and bottom are. */
interface Band {
  top: number;
  bottom: number;
}

/**
 * The piece's edges, of the sizes shown: its cutting line, or where that isn't one closed line (open
 * lines that branch, as at two hem lengths), the lines it's drawn with, less its printed lines.
 */
interface Shape {
  bounds: paper.Rectangle;
  lines: paper.PathItem[];
}

/** What a piece's places are measured from: its edges as it lies, and as it stands on its grainline. */
interface PiecePlace {
  shape: Shape;
  screen: Frame;
  grain: Frame;
  /** Its printed lengthen and shorten lines in the grain frame, from the bottom up. */
  bands: Band[];
}

const ORIGIN = new paper.Point(0, 0);
const turned = (p: XY, by: number) => new paper.Point(p.x, p.y).rotate(by, ORIGIN);

/**
 * How far to turn a piece so its grainline runs down the page: the end that goes down is the lower
 * one, or for a level grainline the one on the right. None without a grainline.
 */
function grainTurn(piece: paper.Layer): number {
  const grain = Engine.getGrainline(piece);
  if (!grain) return 0;
  let d = grain.b.subtract(grain.a);
  if (d.length < 1) return 0;
  const level = Math.abs(d.y) <= d.length * Math.sin((10 * Math.PI) / 180);
  if (level ? d.x < 0 : d.y < 0) d = d.multiply(-1);
  return 90 - d.angle;
}

const unite = (rects: paper.Rectangle[]) => rects.reduce((a, b) => a.unite(b));
const distanceTo = (shape: Shape, p: paper.Point) => Math.min(...shape.lines.map((l) => l.getNearestPoint(p).getDistance(p)));

function frameOf(shape: Shape, turn: number, side: ReturnType<typeof findCentreFrontSide>): Frame {
  const bounds = unite(
    shape.lines.map((line) => {
      const copy = line.clone({ insert: false }) as paper.PathItem;
      copy.rotate(turn, ORIGIN);
      return copy.bounds;
    }),
  );
  const towards = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[side];
  const x = turned({ x: towards[0], y: towards[1] }, turn).x;
  return { turn, bounds, centre: x > 0.5 ? "right" : x < -0.5 ? "left" : null };
}

/** Bands this close together, in pattern units, are one: the two lines of a lengthen or shorten mark. */
const PAIR_GAP = 96;
/** How near a cut is to a printed line, in pattern units, to count as on it: a little to one side, as cuts often are. */
const ON_LINE = 96;
/** How near the piece's edge a printed line's ends are: to its seam line inside a seam allowance. */
const EDGE_REACH = 96;
/** Pieces of one printed line, drawn in parts with a gap (round a label, say), this near each other end to end. */
const PART_GAP = 24;

/** A level straight part of a line in the grain frame: how far down it is, and where it starts and ends across. */
interface Stretch {
  y: number;
  from: number;
  to: number;
}

/** The piece's lines of the sizes shown. */
const shownLines = (piece: paper.Layer) =>
  piece.getItems({
    match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && i.name !== "fabricBoundary" && !isGrainPart(i) && !isHiddenSize(i),
  }) as paper.Path[];

/** A straight open line square to the grain (turned by `turn`), as a stretch, or null. */
function levelStretch(line: paper.Path, turn: number): Stretch | null {
  if (line.closed || line.segments.length < 2 || line.length < 48) return null;
  const [first, last] = [line.firstSegment.point, line.lastSegment.point];
  const [a, b] = [turned(first, turn), turned(last, turn)];
  if (Math.abs(b.y - a.y) > 0.14 * Math.abs(b.x - a.x)) return null;
  if (line.segments.some((s) => s.point.getDistance(first.add(s.point.subtract(first).project(last.subtract(first)))) > 2)) return null;
  return { y: (a.y + b.y) / 2, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) };
}

function shapeOf(piece: paper.Layer, turn: number): Shape | null {
  const drawn = shownLines(piece).filter((l) => l.length > 1);
  if (!drawn.length) return null;
  const all = unite(drawn.map((l) => l.bounds));
  const closed = cuttingLine(piece);
  const joined = joinedOutline(drawn)?.outline;
  const outline = joined && (!closed || joined.bounds.area > closed.bounds.area) ? joined : closed;
  // A closed line that's most of the piece is its cutting line, not a mark drawn closed.
  if (outline && outline.bounds.area >= all.area * 0.25) return { bounds: outline.bounds, lines: [outline] };
  const lines = drawn.filter((l) => !levelStretch(l, turn));
  return lines.length ? { bounds: unite(lines.map((l) => l.bounds)), lines } : null;
}

/**
 * The piece's printed lengthen and shorten lines: straight open lines square to its grain that
 * reach from edge to edge, as far down the grain frame as they are, from the bottom up. A line
 * drawn in parts counts as one, and only the sizes shown count.
 */
function printedBands(piece: paper.Layer, shape: Shape, frame: Frame): Band[] {
  const parts: Stretch[] = [];
  for (const line of shownLines(piece)) {
    const part = levelStretch(line, frame.turn);
    const middle = part && line.getPointAt(line.length / 2);
    if (part && middle && distanceTo(shape, middle) >= 4) parts.push(part);
  }
  // Parts at the same depth that meet, end to end, are one line.
  const whole: Stretch[] = [];
  for (const part of parts.sort((m, n) => m.from - n.from)) {
    const joined = whole.find((w) => Math.abs(w.y - part.y) < 1.5 && part.from <= w.to + PART_GAP);
    if (joined) joined.to = Math.max(joined.to, part.to);
    else whole.push({ ...part });
  }
  const nearEdge = (x: number, y: number) => distanceTo(shape, turned({ x, y }, -frame.turn)) <= EDGE_REACH;
  const ys = whole.filter((w) => w.to - w.from >= 0.3 * frame.bounds.width && nearEdge(w.from, w.y) && nearEdge(w.to, w.y)).map((w) => w.y);
  const bands: Band[] = [];
  for (const y of ys.sort((m, n) => n - m)) {
    const last = bands[bands.length - 1];
    if (last && last.top - y <= PAIR_GAP) last.top = y;
    else bands.push({ top: y, bottom: y });
  }
  return bands;
}

export function placeOf(piece: paper.Layer): PiecePlace | null {
  const turn = grainTurn(piece);
  const shape = shapeOf(piece, turn);
  if (!shape || shape.bounds.width < 1 || shape.bounds.height < 1) return null;
  const side = findCentreFrontSide(piece);
  const grain = frameOf(shape, turn, side);
  return { shape, screen: frameOf(shape, 0, side), grain, bands: printedBands(piece, shape, grain) };
}

function placingOn(from: Frame, onto: Frame): Placing {
  const [a, b] = [from.bounds, onto.bounds];
  const mirrored = !!from.centre && !!onto.centre && from.centre !== onto.centre;
  return {
    mirrored,
    to: (point) => {
      const p = turned(point, from.turn);
      const across = (p.x - a.left) / a.width;
      const up = a.bottom - p.y;
      // Off the top of a shorter piece, as far up it for its height instead.
      const y = b.bottom - (up > b.height ? (up / a.height) * b.height : up);
      const placed = turned({ x: mirrored ? b.right - across * b.width : b.left + across * b.width, y }, -onto.turn);
      return { x: placed.x, y: placed.y };
    },
  };
}

/** A step's settings, with its points where they go on the other piece. */
function placedSettings(step: SavedAlteration, settings: unknown, placing: Placing, grainAngle: number | null): unknown {
  const placed = withPoints(settings, placing.to);
  if (step.type !== "slash_spread") return placed;
  const slash = placed as SlashSettings;
  // It moves along this piece's own grainline, if it did along the other's.
  const along = slash.grainAngle == null ? null : grainAngle;
  // Which side of a straight cut moves is told from the way it's drawn, which turns over with the mirror.
  const swapSide = placing.mirrored && !slash.slashCorners?.length ? !slash.swapSide : !!slash.swapSide;
  return { ...slash, grainAngle: along, swapSide };
}

/** A single straight cut: the only kind that's put on a printed line or stretched across the piece. */
const isPlainCut = (s: SlashSettings) => !!s.slashStart && !!s.slashEnd && !s.slashCorners?.length && !s.relief && !s.several;

/** The cut's middle, as far down the grain frame as it is. */
const cutDepth = (s: SlashSettings, turn: number) => (turned(s.slashStart!, turn).y + turned(s.slashEnd!, turn).y) / 2;

/** Where a cut on a printed band of `from` goes down the grain frame of `onto`, or null if it isn't on one or there's none to match. */
function onPrintedLine(saved: SlashSettings, placed: SlashSettings, from: PiecePlace, onto: PiecePlace): number | null {
  const start = turned(saved.slashStart!, from.grain.turn);
  const end = turned(saved.slashEnd!, from.grain.turn);
  if (Math.abs(end.y - start.y) > 0.14 * Math.abs(end.x - start.x)) return null;
  const depth = (start.y + end.y) / 2;
  const index = from.bands.findIndex((b) => depth >= b.top - ON_LINE && depth <= b.bottom + ON_LINE);
  if (index < 0) return null;
  // The same one counted from the bottom if both have as many, otherwise the nearest to where it went.
  const here = cutDepth(placed, onto.grain.turn);
  const nearest = [...onto.bands].sort((m, n) => Math.abs((m.top + m.bottom) / 2 - here) - Math.abs((n.top + n.bottom) / 2 - here))[0];
  const band = from.bands.length === onto.bands.length ? onto.bands[index] : nearest && Math.abs((nearest.top + nearest.bottom) / 2 - here) <= 2 * PAIR_GAP ? nearest : null;
  if (!band) return null;
  // As far between its lines, and as far past them, as it was.
  const was = from.bands[index];
  const span = was.bottom - was.top;
  const along = span > 1 ? Math.min(1, Math.max(0, (depth - was.top) / span)) : 0.5;
  return band.top + along * (band.bottom - band.top) + (depth - (was.top + along * span));
}

/** The cut moved `by` down the grain frame turned by `turn`. */
function moved(s: SlashSettings, by: number, turn: number): SlashSettings {
  const shift = (p: XY) => {
    const q = turned(p, turn).add(new paper.Point(0, by)).rotate(-turn, ORIGIN);
    return { x: q.x, y: q.y };
  };
  return { ...s, slashStart: shift(s.slashStart!), slashEnd: shift(s.slashEnd!) };
}

/** The cut along its own line from just before the piece to just past it, or null where its line misses the piece. */
function acrossOutline(s: SlashSettings, shape: Shape): SlashSettings | null {
  const start = new paper.Point(s.slashStart!.x, s.slashStart!.y);
  const dir = new paper.Point(s.slashEnd!.x, s.slashEnd!.y).subtract(start).normalize();
  if (!dir.length) return null;
  const far = (shape.bounds.width + shape.bounds.height) * 2;
  const line = new paper.Path.Line({ from: start.subtract(dir.multiply(far)), to: start.add(dir.multiply(far)), insert: false });
  const along = shape.lines.flatMap((l) => l.getIntersections(line)).map((loc) => loc.point.subtract(start).dot(dir));
  if (along.length < 2) return null;
  // Enough past each edge to grab its end, and never far off the piece when zoomed out.
  const reach = Math.min(96, 32 / (Engine.settings?.zoom || 1));
  const at = (d: number) => {
    const p = start.add(dir.multiply(d));
    return { x: p.x, y: p.y };
  };
  return { ...s, slashStart: at(Math.min(...along) - reach), slashEnd: at(Math.max(...along) + reach) };
}

/**
 * A lengthen's straight cut, put on the other piece's matching printed line if it was on one, and
 * reaching across the piece. Moved back onto the piece if it went off it, and null if it still misses.
 */
function settledCut(saved: SlashSettings, placed: SlashSettings, from: PiecePlace, onto: PiecePlace): SlashSettings | null {
  const turn = onto.grain.turn;
  const printed = onPrintedLine(saved, placed, from, onto);
  const cut = printed == null ? placed : moved(placed, printed - cutDepth(placed, turn), turn);
  const across = acrossOutline(cut, onto.shape);
  if (across) return across;
  const { top, bottom, height } = onto.grain.bounds;
  const depth = cutDepth(cut, turn);
  const inside = Math.min(bottom - height * 0.1, Math.max(top + height * 0.1, depth));
  return acrossOutline(moved(cut, inside - depth, turn), onto.shape);
}

/** The settings that aren't places on the piece (the amount, say), on top of the ones it starts with here. */
function carriedSettings(saved: unknown, fresh: unknown): unknown {
  if (!fresh || typeof fresh !== "object") return null;
  return { ...fresh, ...Object.fromEntries(Object.entries(saved as object).filter(([, value]) => !hasPoints(value))) };
}

/** Starts the open alteration again, with `settings`. */
function startWith(step: SavedAlteration, settings: unknown) {
  const def = alterationDef(step.type);
  def.reset();
  resetAlteredLayer();
  def.start(settings);
}

/**
 * Sets the alteration just started (as a new one) to how `step` was made on another piece. `from` is
 * where that piece was before it. Where its places don't fit this piece, they start as they would for a new one.
 */
export function setAsOn(step: SavedAlteration, from: PiecePlace | null) {
  const settings = settingsOf(step);
  const onto = layerNamed(alterState.originalLayerName);
  if (settings == null || !onto) return;
  const def = alterationDef(step.type);
  const fresh = def.current();
  const { grainAngle } = alterState;
  const here = placeOf(onto);
  if (from && here) {
    // A lengthen goes by the grain; anything else (a blend, with its own angle) by the page.
    const lengthen = step.type === "slash_spread" && !!(settings as SlashSettings).lengthen;
    const placing = lengthen ? placingOn(from.grain, here.grain) : placingOn(from.screen, here.screen);
    const placed = placedSettings(step, settings, placing, grainAngle);
    // A cut that can't be made to cross the piece starts as a new one's would.
    const settled = lengthen && isPlainCut(placed as SlashSettings) ? settledCut(settings as SlashSettings, placed as SlashSettings, from, here) : placed;
    if (settled) {
      startWith(step, settled);
      // Each mark settles onto this piece's lines and darts, as when it's dragged there.
      if (hasPoints(settings)) for (const { key, point } of def.handles?.() ?? []) def.moveHandle?.(key, point);
        if (def.isReady()) return;
    }
  }
  const carried = carriedSettings(settings, fresh);
  if (carried) startWith(step, carried);
}

/** Whether a step can be repeated on another piece. */
export function canRepeat(step: SavedAlteration): boolean {
  const settings = settingsOf(step);
  return settings != null && !!alterationDef(step.type).repeats?.(settings);
}

/** The pieces a step of `piece` can be repeated on: not one altered along with another, as those are changed together. */
export function repeatPieces(piece: paper.Layer): paper.Layer[] {
  return Engine.getLayoutPieces().filter((l) => l !== piece && (!l.data?.alterationRecord || alterationSteps(l).length > 0));
}
