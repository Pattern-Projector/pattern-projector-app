/**
 * Blending between sizes: redraws a piece so it passes from one size to the next along its
 * length. Each body measurement (bust, waist, hip) has a size picked for it in the toolbar, kept
 * with the pattern. The piece either takes one of them whole (a sleeve takes the bust), or is blended down its
 * grainline, with a level line for each measurement to drag (see lib/pattern-geometry/blend-sizes.ts).
 *
 * It works on the copy of the piece. Every size's lines stay on it, faded, while it's open, and are
 * taken off when it's applied, leaving the blended outline, its notches and the markings of the
 * size nearest to each place.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import { blendPiece, guessLevels, markingsToKeep, valueAlongGrain } from "@/lib/pattern-geometry/blend-sizes";
import { DEFAULT_MATCH_OPTIONS, scaleMatchOptions } from "@/lib/pattern-geometry/match-sizes";
import { MEASUREMENTS, type Measurement } from "@/lib/pattern-geometry/sizes";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { blendablePieceOf, sizeStyleKeyOf, type BlendablePiece } from "@/views/edit/engine/size-outlines";
import type { AlterationDef } from "./registry";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { GUIDE_BLUE } from "./draw";
import { withoutAltered } from "./utils";

/** How the piece takes its sizes, as saved. The sizes picked for the measurements are the pattern's, not the step's. */
interface BlendSettings {
  /** The measurements this piece uses. With one (a sleeve takes the bust), the whole piece is that size; with more, it blends down its length. */
  used: Measurement[];
  /** How far along the grainline each measurement is, from the piece's top, in pattern units. */
  levels: Record<Measurement, number>;
}

/** How faded the lines of the sizes being blended are while it's open. */
const SOURCE_OPACITY = 0.25;
/** The least between two level lines, in pattern units (1/4 in). */
const LEVEL_GAP = 24;

let piece: BlendablePiece | null = null;
let used: Measurement[] = [...MEASUREMENTS];
let levels: Record<Measurement, number> = { bust: 0, waist: 0, hip: 0 };
/** The piece's grainline as a unit vector pointing down, and how far along it the piece's top is. */
let grain: Point2D = { x: 0, y: 1 };
let top = 0;
let length = 0;
/** What was drawn for the blend, taken off and drawn again each time. */
let blended: paper.Item[] = [];
/** Why it can't be done, in words for the person, or null. */
let problem: string | null = null;
/** Something to tell the person that doesn't stop it: the notches are only near where they were. */
let note: string | null = null;

function layerNamed(name: string | null): paper.Layer | null {
  return (name && Engine.paperScope?.project.layers.find((l) => l.name === name)) || null;
}

/** Where along the grainline a point is, from the piece's top. */
const alongOf = (p: Point2D) => p.x * grain.x + p.y * grain.y - top;

/** The size picked for a measurement (its id): the smallest when none is. */
export function blendSizeFor(measurement: Measurement): string | null {
  const picked = Engine.settings.measurementSizes?.[measurement];
  return picked ?? piece?.sizes[0]?.id ?? null;
}

/** The sizes to pick from, smallest first. */
export function blendSizeChoices(): BlendablePiece["sizes"] {
  return piece?.sizes ?? [];
}

/** Picks the size for a measurement, and has the piece use it. It's the pattern's, so it stays for the next piece. */
export function pickBlendSize(measurement: Measurement, id: string) {
  Engine.settings.measurementSizes = { ...Engine.settings.measurementSizes, [measurement]: id };
  setBlendUses(measurement, true);
}

/**
 * The size value (the place in the piece's sizes, smallest first) picked for a measurement. A size
 * this piece isn't drawn in is taken as the nearest one it is, going by the pattern's order.
 */
function sizeFor(measurement: Measurement): number {
  if (!piece) return 0;
  const id = blendSizeFor(measurement);
  const at = piece.sizes.findIndex((s) => s.id === id);
  if (at >= 0) return at;
  const want = piece.patternOrder.indexOf(id ?? "");
  if (want < 0) return 0;
  const distance = (size: { id: string }) => Math.abs(piece!.patternOrder.indexOf(size.id) - want);
  return piece.sizes.reduce((best, size, k) => (distance(size) < distance(piece!.sizes[best]) ? k : best), 0);
}

/** The size value at a point of the piece. */
function valueFn(): (p: Point2D) => number {
  const origin = { x: grain.x * top, y: grain.y * top };
  return valueAlongGrain(
    used.map((m) => ({ along: levels[m], size: sizeFor(m) })),
    origin,
    grain,
  );
}

/** The direction of the outline at a point of it, in degrees. */
function directionAt(points: readonly Point2D[], p: Point2D): number {
  let best = { d: Infinity, angle: 0 };
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const d = Math.hypot(mid.x - p.x, mid.y - p.y);
    if (d < best.d) best = { d, angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
  }
  return best.angle;
}

/** Why a piece can't be blended, in words for the person. */
function whyNot(reason: string, piece: string): string {
  const key = { "corner-count": "Blend.cornerCount", "corner-order": "Blend.cornerOrder", "no-corners": "Blend.noCorners" }[reason] ?? "Blend.cornerOrder";
  return t(key).replace("{piece}", piece);
}

/** Takes off what was drawn for the blend. */
function clearBlended() {
  for (const item of blended) item.remove();
  blended = [];
}

/** The level lines, with a label each, across the piece. */
function drawLevels(width: { left: number; right: number }) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  const across = { x: -grain.y, y: grain.x };
  for (const m of used) {
    const base = { x: grain.x * (top + levels[m]), y: grain.y * (top + levels[m]) };
    const a = new scope.Point(base.x + across.x * width.left, base.y + across.y * width.left);
    const b = new scope.Point(base.x + across.x * width.right, base.y + across.y * width.right);
    const line = new scope.Path.Line(a, b);
    line.strokeColor = new scope.Color(GUIDE_BLUE);
    line.strokeWidth = 1.5;
    line.dashArray = [6, 4];
    line.strokeScaling = false;
    line.data = { isHelper: true };
    group.addChild(line);
    const handle = new scope.Path.Circle(a.add(b).divide(2), 9 / zoom);
    handle.fillColor = new scope.Color("#ffffff");
    handle.strokeColor = new scope.Color(GUIDE_BLUE);
    handle.strokeWidth = 2;
    handle.strokeScaling = false;
    handle.data = { isHelper: true };
    group.addChild(handle);
  }
}

/** The colours of the sizes, smallest to largest: the app's blue, purple and yellow, for the light theme the pattern sits on. */
const SIZE_COLOURS = ["#2563eb", "#7341a8", "#f2b632"];

/** The colour at a place (0 to 1) along the sizes, blending from blue through purple to yellow. */
export function sizeColour(share: number): string {
  const at = Math.min(Math.max(share, 0), 1) * (SIZE_COLOURS.length - 1);
  const k = Math.min(Math.floor(at), SIZE_COLOURS.length - 2);
  const mixed = [1, 3, 5].map((i) => {
    const a = parseInt(SIZE_COLOURS[k].slice(i, i + 2), 16);
    const b = parseInt(SIZE_COLOURS[k + 1].slice(i, i + 2), 16);
    return Math.round(a + (b - a) * (at - k)).toString(16).padStart(2, "0");
  });
  return `#${mixed.join("")}`;
}

/** Tints the blended piece from its top to its bottom by the size at each place, so the blend between sizes can be seen. */
function drawOverlay(outline: readonly Point2D[], value: (p: Point2D) => number) {
  if (!piece) return;
  const scope = Engine.paperScope!;
  const sizes = Math.max(1, piece.sizes.length - 1);
  const STEPS = 24;
  const stops = Array.from({ length: STEPS + 1 }, (_, k) => {
    const s = (k / STEPS) * length;
    return [new scope.Color(sizeColour(value({ x: grain.x * (top + s), y: grain.y * (top + s) }) / sizes)), k / STEPS] as [paper.Color, number];
  });
  const tint = new scope.Path({ segments: outline.map((p) => new scope.Point(p.x, p.y)), closed: true, insert: false });
  tint.fillColor = new scope.Color({
    gradient: { stops },
    origin: new scope.Point(grain.x * top, grain.y * top),
    destination: new scope.Point(grain.x * (top + length), grain.y * (top + length)),
  } as unknown as paper.Color);
  tint.strokeColor = null;
  tint.opacity = 0.4;
  tint.data = { isHelper: true };
  getHelperGroup().addChild(tint);
}

/** Where each level line ends on the right of the screen, for the controls beside it, in pattern units. */
export interface PickerSpot {
  measurement: Measurement;
  point: Point2D;
}

type PickerHook = (spots: PickerSpot[] | null) => void;
let pickerHook: PickerHook | null = null;

/** Has the view's controls beside the level lines put where they go (or taken away, with null). */
export function setBlendPickerHook(hook: PickerHook) {
  pickerHook = hook;
}

function placePickers() {
  if (!pickerHook) return;
  if (!piece || problem || used.length < 2) {
    pickerHook(null);
    return;
  }
  // The end of each line that's on the right of the screen, so the picker sits clear of the piece.
  const across = { x: -grain.y, y: grain.x };
  const { left, right } = widthOf(piece);
  const end = across.x >= 0 ? right : left;
  pickerHook(used.map((m) => ({
    measurement: m,
    point: { x: grain.x * (top + levels[m]) + across.x * end, y: grain.y * (top + levels[m]) + across.y * end },
  })));
}

/** The widest the piece is across the grain, as how far it goes to the left and right of the axis. */
function widthOf(p: BlendablePiece): { left: number; right: number } {
  const points = p.outlines.flatMap((o) => o.loop.points);
  const across = points.map((q) => q.x * -grain.y + q.y * grain.x);
  return { left: Math.min(...across) - 12, right: Math.max(...across) + 12 };
}

/** Works the blend out again from the sizes and settings, and draws it and its guides. */
function refresh() {
  drawBlend();
  placePickers();
}

function drawBlend() {
  const scope = Engine.paperScope!;
  const working = layerNamed(alterState.alteredLayerName);
  clearBlended();
  clearHelpers();
  problem = null;
  note = null;
  if (!working || !piece) {
    problem = t("Blend.noSizes");
    return;
  }
  if (used.length === 0) {
    problem = t("Blend.noMeasurement");
    return;
  }
  const value = valueFn();
  // Only the sizes picked are blended: another size that can't be matched doesn't stop it.
  const picked = new Set(used.map(sizeFor));
  const outlines = piece.outlines.filter((o) => picked.has(o.size));
  const result = blendPiece(outlines, value, scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72));
  if (!("outline" in result)) {
    problem = whyNot(result.reason, withoutAltered(working.name));
    for (const item of piece.sourceItems) item.opacity = 1;
    return;
  }

  // The lines of every size fade, except the markings that belong at their place.
  const kept = markingsToKeep(
    piece.markings.map((m) => ({ id: String(m.item.id), size: m.size, centre: m.centre })),
    value,
    piece.outlines.map((o) => o.size),
  );
  for (const item of piece.sourceItems) item.opacity = SOURCE_OPACITY;
  for (const m of piece.markings) m.item.opacity = kept.has(String(m.item.id)) ? 1 : SOURCE_OPACITY;

  // The blended outline, drawn as the last size's outline is.
  const last = outlines.reduce((best, o) => (o.size > best.size ? o : best));
  const styleItem = piece.sourceItems.find((i) => last.loop.strokeIds.includes(String(i.id))) ?? piece.sourceItems[0];
  const outline = new scope.Path({ segments: result.outline.map((p) => new scope.Point(p.x, p.y)), closed: true, insert: false });
  outline.strokeColor = styleItem?.strokeColor ?? new scope.Color("black");
  outline.strokeWidth = styleItem?.strokeWidth ?? 1;
  if (styleItem?.dashArray?.length) outline.dashArray = styleItem.dashArray;
  outline.fillColor = null;
  working.addChild(outline);
  blended.push(outline);

  // Each notch of the last size, moved to its place on the blended outline and turned with it. When
  // the sizes don't have the same notches to match, each goes to the nearest point of the outline.
  if (!result.notchesMatched) note = t("Blend.notchesApproximate");
  last.notchItems.forEach((item, i) => {
    const from = last.notches?.[i];
    if (!from) return;
    const near = result.notchesMatched ? null : outline.getNearestPoint(new scope.Point(from.x, from.y));
    const to = near ? { x: near.x, y: near.y } : result.notches[i];
    if (!to) return;
    const mark = item.clone({ insert: false });
    mark.opacity = 1;
    const own = { ...(mark.data ?? {}) };
    delete own.layer;
    mark.data = own;
    mark.rotate(directionAt(result.outline, to) - directionAt(last.loop.points, from), new scope.Point(from.x, from.y));
    mark.translate(new scope.Point(to.x - from.x, to.y - from.y));
    working.addChild(mark);
    blended.push(mark);
  });
  drawOverlay(result.outline, value);
  if (used.length > 1) drawLevels(widthOf(piece));
}

function startBlend(saved?: BlendSettings) {
  piece = null;
  blended = [];
  problem = null;
  const working = layerNamed(alterState.alteredLayerName);
  if (!working) return;
  piece = blendablePieceOf(working);
  if (!piece) {
    problem = t("Blend.noSizes");
    return;
  }
  // The grainline, pointing down (or across, for a grainline that runs level).
  const line = Engine.getGrainline(working);
  const direction = line ? line.b.subtract(line.a) : null;
  const unit = direction && direction.length > 0 ? direction.normalize() : { x: 0, y: 1 };
  grain = unit.y < -1e-6 || (Math.abs(unit.y) <= 1e-6 && unit.x < 0) ? { x: -unit.x, y: -unit.y } : { x: unit.x, y: unit.y };
  const outline = piece.outlines.reduce((best, o) => (o.loop.area > best.loop.area ? o : best)).loop.points;
  const along = outline.map((p) => p.x * grain.x + p.y * grain.y);
  top = Math.min(...along);
  length = Math.max(...along) - top;
  const chosen = MEASUREMENTS.filter((m) => saved?.used?.includes(m));
  used = saved ? chosen : [...MEASUREMENTS];
  const guess = guessLevels(outline, { x: grain.x * top, y: grain.y * top }, grain);
  levels = saved?.levels ? { ...saved.levels } : guess;
  refresh();
}

/** Takes the lines of the sizes off the piece, leaving what was blended. */
function removeSources(): void {
  if (!piece) return;
  const kept = markingsToKeep(
    piece.markings.map((m) => ({ id: String(m.item.id), size: m.size, centre: m.centre })),
    valueFn(),
    piece.outlines.map((o) => o.size),
  );
  for (const item of piece.sourceItems) item.remove();
  for (const m of piece.markings) {
    if (kept.has(String(m.item.id))) m.item.opacity = 1;
    else m.item.remove();
  }
}

/** Whether the pattern's sizes weren't found, and so are picked by selecting a line of each. */
export function blendNeedsSizes(): boolean {
  return !piece && !!layerNamed(alterState.alteredLayerName);
}

/** How many sizes have been picked by their lines so far. */
export function blendPickedCount(): number {
  return Engine.settings.styleSizes?.length ?? 0;
}

/** Starts the work again, once the sizes have changed. */
function restart() {
  if (piece) {
    for (const item of piece.sourceItems) item.opacity = 1;
    for (const m of piece.markings) m.item.opacity = 1;
  }
  const saved = piece ? { used: [...used], levels: { ...levels } } : undefined;
  clearBlended();
  clearHelpers();
  startBlend(saved);
}

/** Picks the line's style as one of the pattern's sizes, or takes it off again when it was. */
export function pickBlendSizeLine(item: paper.Item) {
  const style = sizeStyleKeyOf(item);
  if (!style) return;
  const picked = Engine.settings.styleSizes ?? [];
  Engine.settings.styleSizes = picked.includes(style) ? picked.filter((k) => k !== style) : [...picked, style];
  restart();
}

/** Forgets the sizes picked by their lines. */
export function resetBlendSizeLines() {
  Engine.settings.styleSizes = null;
  restart();
}

/** Something worth saying that doesn't stop it (or null), for the toolbar. */
export function blendNote(): string | null {
  return note;
}

/** Why it can't be done (or null), for the toolbar. */
export function blendProblem(): string | null {
  return problem;
}

/** Whether the piece uses a measurement's size. */
export function blendUses(measurement: Measurement): boolean {
  return used.includes(measurement);
}

/** Has the piece use a measurement's size, or not (a sleeve uses the bust alone). */
export function setBlendUses(measurement: Measurement, on: boolean) {
  used = MEASUREMENTS.filter((m) => (m === measurement ? on : used.includes(m)));
  refresh();
}

export const blendSizes: AlterationDef<BlendSettings> = {
  version: 1,
  start: startBlend,
  refresh,
  isReady: () => !!piece && !problem,
  current: () => (piece ? { used: [...used], levels: { ...levels } } : null),
  finish() {
    const working = layerNamed(alterState.alteredLayerName);
    if (!working || !piece || problem) return null;
    const settings = { used: [...used], levels: { ...levels } };
    refresh();
    if (problem) return null;
    removeSources();
    blended = [];
    return { pieces: [working], settings };
  },
  reset() {
    clearBlended();
    piece = null;
    problem = null;
    pickerHook?.(null);
  },
  placeControls: placePickers,
  drawGuides: () => {
    if (piece && !problem && used.length > 1) {
      clearHelpers();
      drawLevels(widthOf(piece));
    }
  },
  handles() {
    if (!piece || problem || used.length < 2) return [];
    const scope = Engine.paperScope!;
    const across = { x: -grain.y, y: grain.x };
    const w = widthOf(piece);
    const mid = (w.left + w.right) / 2;
    return used.map((m) => {
      const along = top + levels[m];
      return { key: m, point: new scope.Point(grain.x * along + across.x * mid, grain.y * along + across.y * mid) };
    });
  },
  moveHandle(key, pt) {
    const m = MEASUREMENTS.find((x) => x === key);
    if (!m) return;
    // Between the lines either side of it, which it can't cross.
    const order = used.indexOf(m);
    if (order < 0) return;
    const lo = order > 0 ? levels[used[order - 1]] + LEVEL_GAP : 0;
    const hi = order < used.length - 1 ? levels[used[order + 1]] - LEVEL_GAP : length;
    levels[m] = Math.min(Math.max(alongOf(pt), lo), Math.max(lo, hi));
    refresh();
  },
  summary: (s) => (s.used.length === 1 ? t(`Blend.${s.used[0]}`) : t("Blend.blend")),
};
