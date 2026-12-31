/**
 * Blending between sizes: redraws a piece so it passes from one size to the next along its
 * length. Each blend line across the piece has a size: the piece is fully that size at the line,
 * blends from one line to the next, and stays the same size beyond the first and last (see
 * lib/pattern-geometry/blend-sizes.ts). With one line, the whole piece is its size. The lines lie
 * across an axis, which is the grainline unless it's turned (a piece cut on the bias has its grainline across the body).
 *
 * It works on the copy of the piece. Every size's lines stay on it, faded, while it's open, and are
 * taken off when it's applied, leaving the blended outline, its notches, the lines drawn to it (a
 * dart's legs) blended with it, and the other markings of the size nearest to each place.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import { blendPiece, directionAt, markingsToKeep, sizeMixer, valueAlongGrain } from "@/lib/pattern-geometry/blend-sizes";
import { blendLine, planLines, type LinePlan } from "@/lib/pattern-geometry/size-lines";
import { MEASUREMENTS, type Measurement } from "@/lib/pattern-geometry/sizes";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { blendablePieceOf, sizeStyleKeyOf, type BlendablePiece } from "@/views/edit/engine/size-outlines";
import { CORNER_OPTIONS, keepSizeCorners, sizeCornersOf, type SizeCorner } from "@/views/edit/engine/size-corners";
import type { AlterationDef } from "./registry";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { addHaloText, GUIDE_BLUE } from "./draw";
import { alterationSteps } from "./steps";
import { closeCornerMatching, cornersNow, drawCorners, isMatchingCorners, numbered, openCornerMatching, setCorners, setMatchedSizes, setWrongCorner } from "./corner-pairs";

/** A blend line: how far along the axis it is from the piece's top, in pattern units, and the size (its id) the piece is there. */
interface BlendLine {
  at: number;
  size: string;
}

/** How the piece takes its sizes, as saved. */
interface BlendSettings {
  /** Top to bottom. At least one. */
  lines: BlendLine[];
  /** How far the axis is turned from the grainline, in degrees clockwise. */
  angle: number;
  /** The corners matched between the sizes by hand. Without them, the app matches its own. */
  corners?: SizeCorner[];
}

/** How close to a multiple of 45° from the grainline a turn settles on it, in degrees. */
const TURN_SNAP = 4;
/** How close to 45° a grainline has to be for the piece to be taken as cut on the bias, in degrees. */
const BIAS_WITHIN = 10;

/** How faded the lines of the sizes being blended are while it's open. */
const SOURCE_OPACITY = 0.25;
/** The least between two blend lines, in pattern units (1/4 in). */
const LINE_GAP = 24;

let piece: BlendablePiece | null = null;
let lines: BlendLine[] = [];
/** Which lines inside the piece are blended, and which kept, for the sizes picked (`sizes`). Kept until they change. */
let linePlan: { sizes: string; plan: LinePlan } | null = null;
/** While a line is dragged, the place each line had when it was picked up, so its colour stays the same as it passes others. Null otherwise. */
let placesHeld: number[] | null = null;
/** The piece's grainline as a unit vector pointing down (straight down if it has none). */
let grainline: Point2D = { x: 0, y: 1 };
let hasGrainline = false;
/** How far the axis is turned from the grainline, in degrees clockwise. */
let angle = 0;
/** The axis the piece is blended along, as a unit vector, how far along it the piece's top is, and how long the piece is along it. */
let grain: Point2D = { x: 0, y: 1 };
let top = 0;
let length = 0;
/** The outline the axis is measured over, and its middle, which the axis turns about. */
let measured: readonly Point2D[] = [];
let middle: Point2D = { x: 0, y: 0 };
/** The blended outline as last worked out, to tint again when the guides are. */
let tinted: readonly Point2D[] | null = null;
/** What was drawn for the blend, taken off and drawn again each time. */
let blended: paper.Item[] = [];
/** Why it can't be done, in words for the person, or null. */
let problem: string | null = null;
/** Something to tell the person that doesn't stop it: the notches are only near where they were. */
let note: string | null = null;

function layerNamed(name: string | null): paper.Layer | null {
  return (name && Engine.paperScope?.project.layers.find((l) => l.name === name)) || null;
}

/** Turns the axis to `degrees` from the grainline, and measures the piece along it. */
function setAxis(degrees: number) {
  angle = degrees;
  const r = (degrees * Math.PI) / 180;
  grain = { x: grainline.x * Math.cos(r) - grainline.y * Math.sin(r), y: grainline.x * Math.sin(r) + grainline.y * Math.cos(r) };
  const along = measured.map((p) => p.x * grain.x + p.y * grain.y);
  top = Math.min(...along);
  length = Math.max(...along) - top;
}

/** Turns the axis so it points away from `pt`, which the turning handle is dragged to. The blend lines stay as far down the piece. */
function turnTo(pt: Point2D) {
  const up = { x: middle.x - pt.x, y: middle.y - pt.y };
  if (Math.hypot(up.x, up.y) < 1e-6) return;
  let degrees = (Math.atan2(grainline.x * up.y - grainline.y * up.x, grainline.x * up.x + grainline.y * up.y) * 180) / Math.PI;
  const settled = Math.round(degrees / 45) * 45;
  if (Math.abs(degrees - settled) <= TURN_SNAP) degrees = settled;
  const before = length;
  setAxis(Math.min(Math.max(degrees, -90), 90));
  if (before > 0) lines = lines.map((l) => ({ ...l, at: (l.at * length) / before }));
}

/** How far to turn the axis of a piece that hasn't been blended yet: upright on the page if it's cut on the bias, and not at all otherwise. */
function startingAngle(): number {
  if (!hasGrainline) return 0;
  const toUpright = (Math.atan2(grainline.x, grainline.y) * 180) / Math.PI;
  return Math.abs(Math.abs(toUpright) - 45) <= BIAS_WITHIN ? toUpright : 0;
}

/** Where the handle that turns the axis is: clear of the piece's top. */
function turnHandleAt(): Point2D {
  const out = length / 2 + 28 / (Engine.settings?.zoom || 1);
  return { x: middle.x - grain.x * out, y: middle.y - grain.y * out };
}

/** Where along the axis a point is, from the piece's top. */
const alongOf = (p: Point2D) => p.x * grain.x + p.y * grain.y - top;

/** The piece's sizes whose layers are shown, smallest first. All of them when every one is turned off. A size told apart by line style has no layer to turn off. */
function shownSizes(): BlendablePiece["sizes"] {
  const all = piece?.sizes ?? [];
  const hidden = Engine.hiddenLayersOn(layerNamed(alterState.alteredLayerName));
  const shown = all.filter((s) => !hidden.has(s.id));
  return shown.length > 0 ? shown : all;
}

/** The sizes to pick from, smallest first: those shown, and any a blend line already has. */
export function blendSizeChoices(): BlendablePiece["sizes"] {
  const all = piece?.sizes ?? [];
  const offered = new Set([...shownSizes().map((s) => s.id), ...lines.map((l) => l.size)]);
  return all.filter((s) => offered.has(s.id));
}

/** The size (its id) of each blend line, top to bottom. */
export function blendLineSizes(): readonly string[] {
  return lines.map((l) => l.size);
}

/** Picks the size the piece is at one of its blend lines. */
export function pickBlendSize(index: number, id: string) {
  if (!lines[index]) return;
  lines = lines.map((l, i) => (i === index ? { ...l, size: id } : l));
  refresh();
}

/** Adds a blend line, in the middle of the longest stretch without one, as the size the piece is nearest to there. */
export function addBlendLine() {
  if (!piece) return;
  const ends = [0, ...lines.map((l) => l.at), length];
  let k = 0;
  for (let i = 1; i < ends.length - 1; i++) if (ends[i + 1] - ends[i] > ends[k + 1] - ends[k]) k = i;
  if (ends[k + 1] - ends[k] < 2 * LINE_GAP) return;
  const at = (ends[k] + ends[k + 1]) / 2;
  const p = pointAt(at, 0);
  const value = valueFn()(p);
  const size = shownSizes().reduce((best, s) => (Math.abs(sizeFor(s.id) - value) < Math.abs(sizeFor(best.id) - value) ? s : best)).id;
  lines = [...lines.slice(0, k), { at, size }, ...lines.slice(k)];
  refresh();
}

/** Takes a blend line off. The last one stays, as the piece's size. */
export function removeBlendLine(index: number) {
  if (!lines[index] || lines.length < 2) return;
  lines = lines.filter((_, i) => i !== index);
  refresh();
}

/**
 * The size value (the place in the piece's sizes, smallest first) of a size by its id. A size
 * this piece isn't drawn in is taken as the nearest one it is, going by the pattern's order.
 */
function sizeFor(id: string): number {
  if (!piece) return 0;
  const at = piece.sizes.findIndex((s) => s.id === id);
  if (at >= 0) return at;
  const want = piece.patternOrder.indexOf(id);
  if (want < 0) return 0;
  const distance = (size: { id: string }) => Math.abs(piece!.patternOrder.indexOf(size.id) - want);
  return piece.sizes.reduce((best, size, k) => (distance(size) < distance(piece!.sizes[best]) ? k : best), 0);
}

/** The size value at a point of the piece. */
function valueFn(): (p: Point2D) => number {
  const origin = { x: grain.x * top, y: grain.y * top };
  return valueAlongGrain(
    lines.map((l) => ({ along: l.at, size: sizeFor(l.size) })),
    origin,
    grain,
  );
}

/** The sizes picked, by their place in the piece's sizes. */
const pickedSizes = () => new Set(lines.map((l) => sizeFor(l.size)));

/** What becomes of the lines inside the piece (see `planLines`). */
function linesPlan(): LinePlan {
  const picked = pickedSizes();
  const sizes = [...picked].sort((a, b) => a - b).join();
  if (linePlan?.sizes !== sizes) {
    const inside = piece!.markings.map((m) => ({ id: String(m.item.id), size: m.size, centre: m.centre, points: m.points }));
    linePlan = { sizes, plan: planLines(piece!.outlines, inside, picked, CORNER_OPTIONS) };
  }
  return linePlan.plan;
}

/** The markings kept as they're drawn: those that belong at their place. */
const markingsKept = () => markingsToKeep(linesPlan().kept, valueFn(), piece!.outlines.map((o) => o.size));

/** Why a piece can't be blended, in words for the person. */
function whyNot(reason: string, piece: string): string {
  if (cornersNow()) return t(reason === "corner-order" ? "Blend.cornersCrossed" : "Blend.cornersTooFew");
  const key = { "corner-count": "Blend.cornerCount", "corner-order": "Blend.cornerOrder", "no-corners": "Blend.noCorners" }[reason] ?? "Blend.cornerOrder";
  return t(key).replace("{piece}", piece);
}

/** Takes off what was drawn for the blend. */
function clearBlended() {
  for (const item of blended) item.remove();
  blended = [];
}

/** A point `along` the axis from the piece's top and `over` across it. */
function pointAt(along: number, over: number): Point2D {
  return { x: grain.x * (top + along) - grain.y * over, y: grain.y * (top + along) + grain.x * over };
}

/** The blend lines across the piece, each in its own colour with a handle to drag it. One line is the whole piece's size, with nothing to drag. */
function drawLines(width: { left: number; right: number }) {
  if (!piece || lines.length < 2) return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  for (const [i, l] of lines.entries()) {
    const colour = lineColour(colourPlace(i) / Math.max(1, lines.length - 1));
    const [a, b] = [pointAt(l.at, width.left), pointAt(l.at, width.right)];
    const line = new scope.Path.Line(new scope.Point(a.x, a.y), new scope.Point(b.x, b.y));
    line.strokeColor = new scope.Color(colour);
    line.strokeWidth = 2;
    line.dashArray = [6, 4];
    line.strokeScaling = false;
    line.data = { isHelper: true, isBlendLine: true };
    group.addChild(line);
    const handle = new scope.Path.Circle(new scope.Point((a.x + b.x) / 2, (a.y + b.y) / 2), 9 / zoom);
    handle.fillColor = new scope.Color(colour);
    handle.strokeColor = new scope.Color("#ffffff");
    handle.strokeWidth = 2;
    handle.strokeScaling = false;
    handle.data = { isHelper: true };
    group.addChild(handle);
  }
  const at = turnHandleAt();
  const knob = new scope.Path.Circle(new scope.Point(at.x, at.y), 9 / zoom);
  knob.fillColor = new scope.Color(GUIDE_BLUE);
  knob.strokeColor = new scope.Color("#ffffff");
  knob.strokeWidth = 2;
  knob.strokeScaling = false;
  knob.data = { isHelper: true, isBlendTurn: true };
  group.addChild(knob);
  const degrees = String(Math.abs(Math.round(angle)));
  addHaloText(group, new scope.Point(at.x + 16 / zoom, at.y + 4 / zoom), hasGrainline ? t("Edit.angleToGrain").replace("{deg}", degrees) : `${degrees}°`, 12, undefined, "left");
}

/** A blend line's place among the lines, for its colour. */
const colourPlace = (index: number) => placesHeld?.[index] ?? index;

/**
 * Where a line can go nearest to `along`, with the others (top to bottom) where they are: at least
 * LINE_GAP from each, so it jumps over one once it's dragged past it. `index` is how many of them
 * are above it there. Null when there's no room for it anywhere.
 */
function nearestRoom(along: number, others: readonly BlendLine[]): { at: number; index: number } | null {
  let best: { at: number; index: number } | null = null;
  for (let index = 0; index <= others.length; index++) {
    const lo = index > 0 ? others[index - 1].at + LINE_GAP : 0;
    const hi = index < others.length ? others[index].at - LINE_GAP : length;
    if (lo > hi) continue;
    const at = Math.min(Math.max(along, lo), hi);
    if (!best || Math.abs(at - along) < Math.abs(best.at - along)) best = { at, index };
  }
  return best;
}

/** The colours of the blend lines, top to bottom: blue, pink and orange, which stay apart for colour-blind users. */
const SIZE_COLOURS = ["#0072b2", "#cc79a7", "#e69f00"];

/** A colour's hue (degrees), saturation and lightness (0 to 1). */
function hslOf(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const l = max - d / 2;
  if (d === 0) return [0, 0, l];
  const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, d / (1 - Math.abs(2 * l - 1)), l];
}

/** The colour at a place (0 to 1) from the first blend line to the last, from blue through pink to orange. Mixed in HSL, the short way round the hues, so it doesn't go muddy between them. */
export function lineColour(share: number): string {
  const at = Math.min(Math.max(share, 0), 1) * (SIZE_COLOURS.length - 1);
  const k = Math.min(Math.floor(at), SIZE_COLOURS.length - 2);
  const u = at - k;
  if (u === 0 || u === 1) return SIZE_COLOURS[k + u];
  const [a, b] = [hslOf(SIZE_COLOURS[k]), hslOf(SIZE_COLOURS[k + 1])];
  const turn = ((b[0] - a[0] + 540) % 360) - 180;
  const h = (a[0] + turn * u + 360) % 360;
  const s = a[1] + (b[1] - a[1]) * u;
  const l = a[2] + (b[2] - a[2]) * u;
  const channel = (n: number) => {
    const x = (n + h / 30) % 12;
    const v = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(x - 3, 9 - x, 1));
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/** Tints the blended piece from each blend line's colour to the next, over the same stretches as the sizes blend. */
function drawOverlay(outline: readonly Point2D[]) {
  if (!piece) return;
  const scope = Engine.paperScope!;
  const last = Math.max(1, lines.length - 1);
  const place = valueAlongGrain(lines.map((l, i) => ({ along: l.at, size: colourPlace(i) })), { x: grain.x * top, y: grain.y * top }, grain);
  const STEPS = 24;
  const stops = Array.from({ length: STEPS + 1 }, (_, k) => {
    const s = (k / STEPS) * length;
    return [new scope.Color(lineColour(place({ x: grain.x * (top + s), y: grain.y * (top + s) }) / last)), k / STEPS] as [paper.Color, number];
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

/** Where a blend line's size picker goes, in pattern units. */
export interface PickerSpot {
  index: number;
  point: Point2D;
}

type PickerHook = (spots: PickerSpot[] | null) => void;
let pickerHook: PickerHook | null = null;

/** Has the view's controls on the piece put where they go (or taken away, with null). */
export function setBlendPickerHook(hook: PickerHook) {
  pickerHook = hook;
}

function placePickers() {
  if (!pickerHook) return;
  if (!piece || lines.length === 0 || isMatchingCorners()) {
    pickerHook(null);
    return;
  }
  const w = widthOf(piece);
  // At the end of each line that's on the right of the screen. With one line there's none drawn, so it's in the middle of the piece.
  const end = -grain.y >= 0 ? w.right : w.left;
  pickerHook(lines.length === 1
    ? [{ index: 0, point: pointAt(length / 2, (w.left + w.right) / 2) }]
    : lines.map((l, index) => ({ index, point: pointAt(l.at, end) })));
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
  tinted = null;
  problem = null;
  note = null;
  if (!working || !piece) {
    problem = t("Blend.noSizes");
    return;
  }
  const value = valueFn();
  // Only the sizes picked are blended: another size that can't be matched doesn't stop it.
  const picked = pickedSizes();
  const outlines = piece.outlines.filter((o) => picked.has(o.size));
  const order = [...outlines].sort((a, b) => a.size - b.size);
  setMatchedSizes(order.map((outline, i) => ({ id: piece!.sizes[outline.size].id, colour: lineColour(i / Math.max(1, order.length - 1)), outline })));
  const result = blendPiece(outlines, value, CORNER_OPTIONS, outlines.length > 1 ? numbered() : undefined);
  setWrongCorner("outline" in result ? null : (result.corner ?? null));
  if (!("outline" in result)) {
    problem = whyNot(result.reason, Engine.withoutAltered(working.name));
    for (const item of piece.sourceItems) item.opacity = isMatchingCorners() ? SOURCE_OPACITY : 1;
    drawGuidesNow();
    return;
  }

  // The lines of every size fade, except the markings that belong at their place.
  const kept = markingsKept();
  for (const item of piece.sourceItems) item.opacity = SOURCE_OPACITY;
  for (const m of piece.markings) m.item.opacity = kept.has(String(m.item.id)) ? 1 : SOURCE_OPACITY;

  // The blended outline, drawn as the last size's outline is.
  const last = outlines.reduce((best, o) => (o.size > best.size ? o : best));
  const styleItem = piece.sourceItems.find((i) => last.loop.strokeIds.includes(String(i.id))) ?? piece.sourceItems[0];
  const outline = new scope.Path({ segments: result.outline.map((p) => new scope.Point(p.x, p.y)), closed: true, insert: false });
  outline.strokeColor = styleItem?.strokeColor ?? new scope.Color("black");
  outline.strokeWidth = styleItem?.strokeWidth ?? 1;
  outline.strokeScaling = styleItem?.strokeScaling ?? false;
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

  // The lines drawn to the outline, like a dart's legs, blended with it. Drawn as the last size's are.
  const mix = sizeMixer([...picked].sort((a, b) => a - b), value);
  for (const line of linesPlan().blended) {
    const like = piece.markings.find((m) => String(m.item.id) === line.id);
    if (!like) continue;
    const mark = like.item.clone({ insert: false }) as paper.Path;
    mark.removeSegments();
    mark.addSegments(blendLine(line, mix, result.outline).map((p) => new scope.Segment(new scope.Point(p.x, p.y))));
    mark.opacity = 1;
    const own = { ...(mark.data ?? {}) };
    delete own.layer;
    mark.data = own;
    working.addChild(mark);
    blended.push(mark);
  }
  tinted = result.outline;
  drawOverlay(result.outline);
  drawGuidesNow();
}

/** What's dragged or selected on the piece: the blend lines, or the corners while they're being matched. */
function drawGuidesNow() {
  if (isMatchingCorners()) drawCorners();
  else drawLines(widthOf(piece!));
}

/** Whether the piece is graded between sizes, so there are corners to match. */
export const canMatchCorners = () => !!piece && pickedSizes().size > 1;

/** Starts matching the sizes' corners by hand. */
export function startMatchingCorners() {
  openCornerMatching();
  refresh();
}

/** Goes back to the blend lines, and keeps the corners with the piece for New size and the next time it's graded. */
export function doneMatchingCorners() {
  closeCornerMatching();
  // Not when it's altered already: the piece the corners would go on isn't the one they were matched on.
  const own = alterState.stepsBefore.length === 0 ? layerNamed(alterState.stepOriginalName ?? alterState.originalLayerName) : null;
  if (own && piece) {
    keepSizeCorners(own, piece, cornersNow());
    // They stay with it if the grading's cancelled, so the pattern needs saving.
    Engine.markChanged();
  }
  refresh();
}

/** A size's name, by its id. */
export const blendSizeName = (id: string) => piece?.sizes.find((s) => s.id === id)?.name ?? "";

/** The lines of a piece that hasn't been blended yet: one near its top and one near its bottom, in the sizes the last blend went between. */
function startingLines(): BlendLine[] {
  let ends: [string | undefined, string | undefined] = [Engine.settings.measurementSizes?.bust, Engine.settings.measurementSizes?.hip];
  for (const layer of Engine.paperScope?.project.layers ?? []) {
    for (const step of alterationSteps(layer)) {
      const last = step.type === "blend_sizes" && step.v === 3 ? (step.settings as BlendSettings).lines : null;
      if (last && last.length > 1) ends = [last[0].size, last[last.length - 1].size];
    }
  }
  const all = shownSizes();
  ends = ends.map((id) => (all.some((s) => s.id === id) ? id : undefined)) as typeof ends;
  return [
    { at: length * 0.25, size: ends[0] ?? all[0].id },
    { at: length * 0.75, size: ends[1] ?? all[all.length - 1].id },
  ];
}

function startBlend(saved?: BlendSettings) {
  piece = null;
  linePlan = null;
  blended = [];
  problem = null;
  placesHeld = null;
  const working = layerNamed(alterState.alteredLayerName);
  if (!working) return;
  piece = blendablePieceOf(working);
  if (!piece) {
    problem = t("Blend.noSizes");
    return;
  }
  // The grainline, pointing down (or across, for a grainline that runs level).
  hasGrainline = false;
  const line = Engine.getGrainline(working);
  const direction = line ? line.b.subtract(line.a) : null;
  const unit = direction && direction.length > 0 ? direction.normalize() : { x: 0, y: 1 };
  hasGrainline = !!direction && direction.length > 0;
  grainline = unit.y < -1e-6 || (Math.abs(unit.y) <= 1e-6 && unit.x < 0) ? { x: -unit.x, y: -unit.y } : { x: unit.x, y: unit.y };
  const outline = piece.outlines.reduce((best, o) => (o.loop.area > best.loop.area ? o : best)).loop.points;
  measured = outline;
  const xs = outline.map((p) => p.x);
  const ys = outline.map((p) => p.y);
  middle = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  setAxis(saved ? (saved.angle ?? 0) : startingAngle());
  setCorners(saved ? (saved.corners ?? null) : sizeCornersOf(layerNamed(alterState.originalLayerName), piece));
  lines = (saved?.lines ?? startingLines()).map((l) => ({ ...l }));
  refresh();
}

/** Takes the lines of the sizes off the piece, leaving what was blended. */
function removeSources(): void {
  if (!piece) return;
  const kept = markingsKept();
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
  const saved = piece ? settingsNow() : undefined;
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

/** Whether the piece was made by a dart that isn't a step (a fish-eye carried across a seam), so it can't be done again after the blend. */
function hasFixedDart(): boolean {
  const original = layerNamed(alterState.originalLayerName);
  return original?.data?.alterationRecord?.type === "dart" && alterationSteps(original).length === 0;
}

/** Something worth saying that doesn't stop it (or null), for the toolbar. */
export function blendNote(): string | null {
  if (hasFixedDart()) return t("Blend.fishEyeFirst");
  return note ?? (alterState.stepsAfter.some((s) => s.type === "dart") ? t("Blend.dartsAfter") : null);
}

/** Why it can't be done (or null), for the toolbar. */
export function blendProblem(): string | null {
  return problem;
}

function settingsNow(): BlendSettings {
  const corners = cornersNow();
  return { lines: lines.map((l) => ({ ...l })), angle, ...(corners ? { corners } : {}) };
}

/**
 * A blend saved in an older shape, as lines that give the same piece. Version 1 had a level each
 * for bust, waist and hip, with the sizes kept on the pattern. Version 2 had lines with a band to
 * blend over, between areas of one size: the edges of each band are where it's fully each size.
 */
function upgraded(saved: unknown, version: number): BlendSettings | null {
  const old = saved as { used?: Measurement[]; levels?: Record<Measurement, number>; sizes?: string[]; lines?: { at: number; width: number }[]; angle?: number } | null | undefined;
  if (!old) return null;
  const angle = old.angle ?? 0;
  if (version === 2) {
    const { sizes, lines: bands } = old;
    if (!sizes?.length || !bands) return null;
    if (bands.length === 0) return { lines: [{ at: 0, size: sizes[0] }], angle };
    return { lines: bands.flatMap((b, i) => [{ at: b.at - b.width / 2, size: sizes[i] }, { at: b.at + b.width / 2, size: sizes[i + 1] }]), angle };
  }
  const used = MEASUREMENTS.filter((m) => old.used?.includes(m));
  if (used.length === 0 || (used.length > 1 && !old.levels)) return null;
  return { lines: used.map((m) => ({ at: old.levels?.[m] ?? 0, size: Engine.settings.measurementSizes?.[m] ?? "" })), angle };
}

export const blendSizes: AlterationDef<BlendSettings> = {
  version: 3,
  // Pieces sewn together need the same sizes where they meet.
  repeats: () => true,
  // Another piece has corners of its own.
  forAnotherPiece: ({ corners: _, ...settings }) => settings,
  upgrade: (saved, version) => upgraded(saved.settings, version),
  start: startBlend,
  refresh,
  isReady: () => !!piece && !problem,
  current: () => (piece ? settingsNow() : null),
  finish() {
    const working = layerNamed(alterState.alteredLayerName);
    if (!working || !piece || problem) return null;
    if (isMatchingCorners()) doneMatchingCorners();
    const settings = settingsNow();
    refresh();
    if (problem) return null;
    removeSources();
    blended = [];
    return { pieces: [working], settings };
  },
  reset() {
    clearBlended();
    piece = null;
    linePlan = null;
    tinted = null;
    problem = null;
    placesHeld = null;
    setCorners(null);
    setMatchedSizes([]);
    pickerHook?.(null);
  },
  placeControls: placePickers,
  drawGuides: () => {
    if (!piece) return;
    clearHelpers();
    if (tinted) drawOverlay(tinted);
    drawGuidesNow();
  },
  handles() {
    if (!piece || lines.length < 2 || isMatchingCorners()) return [];
    const scope = Engine.paperScope!;
    const w = widthOf(piece);
    const handle = (key: string, p: Point2D) => ({ key, point: new scope.Point(p.x, p.y) });
    return [handle("turn", turnHandleAt()), ...lines.map((l, i) => handle(`line:${i}`, pointAt(l.at, (w.left + w.right) / 2)))];
  },
  moveHandle(key, pt) {
    if (key === "turn") {
      turnTo(pt);
      refresh();
      return;
    }
    const i = Number(key.split(":")[1]);
    if (!lines[i]) return;
    const others = lines.filter((_, k) => k !== i);
    const room = nearestRoom(alongOf(pt), others);
    if (!room) return;
    const places = placesHeld ?? lines.map((_, k) => k);
    placesHeld = places.filter((_, k) => k !== i);
    placesHeld.splice(room.index, 0, places[i]);
    lines = [...others.slice(0, room.index), { ...lines[i], at: room.at }, ...others.slice(room.index)];
    refresh();
    return `line:${room.index}`;
  },
  dropHandle() {
    if (!placesHeld) return;
    placesHeld = null;
    refresh();
  },
  summary: (s) => (s.lines.length === 1 ? t("Blend.oneSize") : t("Blend.blend")),
};
