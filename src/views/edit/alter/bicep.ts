/**
 * Bicep adjustment: makes a sleeve wider at the bicep (a full bicep) or narrower (a small bicep,
 * overlapped), with the cap's height kept or let change (see bicep-plan.ts for how).
 *
 * Like the bust adjustment, it starts as a template: a sleeve, its cap up, in the clear part of
 * the screen, to move, turn and flip onto the piece. Its marks (the cap's top notch, each
 * underarm and the hem) snap onto the sleeve's outline when dragged near it, and once they're all
 * on it the sleeve can be spread or overlapped.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { SpreadDirection, SpreadUnit } from "./types";
import type { AlterationDef } from "./registry";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { cuttingLine, formatFractionOrDecimal, isGrainPart, joinedOutline, renderOriginalGhost, resetAlteredLayer, templateBox, useSeamAllowance } from "./utils";
import { addHaloText, addHingeMarker, addMark, addSpreadWedge, GUIDE_BLUE, guideTint } from "./draw";
import { moveParts } from "./parts";
import { chainOf, halvesAlong, lengthAlong, replaceStretch, shownOnPiece, smoothAcross } from "./true-up";
import { drawTemplateButtons } from "./template-buttons";
import { bicepPlan, LOWER_LEFT, LOWER_RIGHT, UPPER_LEFT, UPPER_RIGHT, type BicepMark, type BicepMarks, type BicepPlan } from "./bicep-plan";

type XY = { x: number; y: number };

interface BicepSettings {
  marks: Record<BicepMark, XY>;
  amount: number;
  unit: SpreadUnit;
  /** Add for a full bicep, remove for a small one. */
  direction: SpreadDirection;
  keepCapHeight: boolean;
  seamAllowance: string;
  seamAllowanceUnit: SpreadUnit;
}

const MARK_ORDER: BicepMark[] = ["cap", "left", "right", "hem"];

let marks: BicepMarks | null = null;
let keepCapHeight = false;
let plan: BicepPlan | null = null;
/** The marks make a sleeve (whether or not it can spread as much as asked). */
let marksFit = false;

function layerNamed(name: string | null): paper.Layer | null {
  return (name && Engine.paperScope?.project.layers.find((l) => l.name === name)) || null;
}

/**
 * A piece's outline as one line: its biggest closed shape (the biggest part of a compound one),
 * or its lines joined round it (a cutting line drawn as open lines, as from a PDF), whichever is
 * bigger. A logo or a letter can be closed, so the biggest wins, not the closed one.
 */
function outlineOf(layer: paper.Layer): paper.Path | null {
  const scope = Engine.paperScope!;
  const line = cuttingLine(layer);
  const area = (p: paper.Path) => p.bounds.width * p.bounds.height;
  const parts = (line ? (line.className === "Path" ? [line] : line.children) : []) as paper.Path[];
  const closed = [...parts].sort((a, b) => area(b) - area(a))[0] ?? null;
  const lines = layer.getItems({ class: scope.Path, match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper }) as paper.Path[];
  const joined = joinedOutline(lines)?.outline ?? null;
  const best = [closed, joined].filter((p): p is paper.Path => !!p).sort((a, b) => area(b) - area(a))[0];
  return best ?? null;
}

/** The template at true size, in inches from its cap, cap up: a 5½ in cap, a 13 in bicep, 23 in long. */
const TEMPLATE: Record<BicepMark, [number, number]> = { cap: [0, 0], left: [-6.5, 5.5], right: [6.5, 5.5], hem: [0, 23] };
const TEMPLATE_SIZE = { width: 13, height: 23 };
/** How near the outline (on screen) a mark has to be dragged to snap onto it. */
const SNAP_REACH_PX = 40;

/** The template in the middle of the clear part of the screen, at true size or as big as fits. */
function placedTemplate(): BicepMarks {
  const scope = Engine.paperScope!;
  const box = templateBox(TEMPLATE_SIZE.width * 96, TEMPLATE_SIZE.height * 96);
  const per = box.height / TEMPLATE_SIZE.height;
  const at = ([x, y]: [number, number]) => new scope.Point(box.center.x + x * per, box.top + y * per);
  return { cap: at(TEMPLATE.cap), left: at(TEMPLATE.left), right: at(TEMPLATE.right), hem: at(TEMPLATE.hem) };
}

/**
 * The template's cap, in inches from its top, left half (the right is its mirror): out of the
 * underarm it scoops in (concave), then curves over the top (convex), as a real sleeve cap does.
 * Each point with its handles, as offsets from it.
 */
const CAP_CURVE: { at: [number, number]; in: [number, number]; out: [number, number] }[] = [
  { at: [-6.5, 5.5], in: [0, 0], out: [1.6, -0.35] },
  { at: [-3.9, 3.3], in: [-0.75, 1.0], out: [0.75, -1.0] },
  { at: [0, 0], in: [-2.3, 0], out: [2.3, 0] },
];

/**
 * The sleeve the marks make: the cap from underarm to underarm (CAP_CURVE, stretched to fit the
 * marks), the sides narrowing a little to the hem.
 */
function templateShape(m: BicepMarks): paper.Path | null {
  const scope = Engine.paperScope!;
  const axis = m.hem.subtract(m.cap);
  if (axis.length < 1) return null;
  const down = axis.normalize();
  const across = m.left.subtract(m.right);
  const half = across.length / 2;
  if (half < 1) return null;
  let toLeft = new scope.Point(-down.y, down.x);
  if (toLeft.dot(across) < 0) toLeft = toLeft.multiply(-1);
  const capHeight = Math.max(m.left.add(m.right).divide(2).subtract(m.cap).dot(down), 1);
  // Inches on the template to the pattern: across (left is less than nought) and down from the cap.
  const vec = ([x, y]: [number, number]) => toLeft.multiply((-x / 6.5) * half).add(down.multiply((y / 5.5) * capHeight));
  const left = CAP_CURVE.map((c) => new scope.Segment(m.cap.add(vec(c.at)), vec(c.in), vec(c.out)));
  const mirror = ([x, y]: [number, number]): [number, number] => [-x, y];
  const right = [...CAP_CURVE].reverse().slice(1).map((c) => new scope.Segment(m.cap.add(vec(mirror(c.at))), vec(mirror(c.out)), vec(mirror(c.in))));
  // The underarms are where the marks are (the curve's ends are stretched onto them).
  left[0].point = m.left.clone();
  right[right.length - 1].point = m.right.clone();
  const hemHalf = half * 0.7;
  return new scope.Path({
    segments: [...left, ...right, m.hem.subtract(toLeft.multiply(hemHalf)), m.hem.add(toLeft.multiply(hemHalf))],
    closed: true,
    insert: false,
  });
}

/** Whether every mark is on the sleeve's outline (dragged onto it, or snapped there). */
function marksOnPiece(): boolean {
  const outline = outlineOf(layerNamed(alterState.originalLayerName)!);
  return !!marks && !!outline && MARK_ORDER.every((key) => outline.getNearestPoint(marks![key]).getDistance(marks![key]) < 0.5);
}

/** Where a mark dragged to `pt` goes: onto the outline (a corner of it, when close) if it's near, or just there. */
function snapped(pt: paper.Point): paper.Point {
  const zoom = Engine.settings?.zoom || 1;
  const outline = outlineOf(layerNamed(alterState.originalLayerName)!);
  const near = outline?.getNearestPoint(pt);
  if (!outline || !near || near.getDistance(pt) > SNAP_REACH_PX / zoom) return pt.clone();
  const corner = outline.segments.find((s) => s.point.getDistance(near) < 10 / zoom);
  return (corner ? corner.point : near).clone();
}

/** How much wider the sleeve is made: less than nought for a small bicep. */
function amountPx(): number {
  const sign = alterState.spreadDirection === "remove" ? -1 : 1;
  return sign * alterState.spreadAmount * (alterState.spreadUnit === "cm" ? 96 / 2.54 : 96);
}

function lengthText(px: number): string {
  const unit = alterState.spreadUnit;
  return `${formatFractionOrDecimal(px / (unit === "cm" ? 96 / 2.54 : 96), unit, 16)} ${unit}`;
}

/** How much longer the cap's seam is now, underarm to underarm, on the cap's own line. Null if it can't be told. */
function capSeamLonger(original: paper.Layer, altered: paper.Layer): number | null {
  if (!plan || !marks) return null;
  const m = marks;
  const at = (part: number, pt: paper.Point) => plan!.moves[part].transform(pt);
  const top = keepCapHeight ? m.cap : plan.moves[plan.partAt(m.cap)].transform(m.cap);
  const before = seamNear(linesOf(original), m.cap);
  const after = seamNear(linesOf(altered), top);
  const was = before ? lengthAlong(before, m.left, m.cap, m.right) : null;
  const now = after ? lengthAlong(after, at(LOWER_LEFT, m.left), top, at(LOWER_RIGHT, m.right)) : null;
  // Measured on different lines, or the wrong way round: not shown.
  if (was === null || now === null || Math.abs(now - was) > was / 2) return null;
  return now - was;
}

function drawLine(group: paper.Group, from: paper.Point, to: paper.Point) {
  const scope = Engine.paperScope!;
  const line = new scope.Path.Line(from, to);
  line.strokeColor = new scope.Color(GUIDE_BLUE);
  line.strokeWidth = 1.5;
  line.dashArray = [4, 4];
  line.strokeScaling = false;
  line.data = { isHelper: true };
  group.addChild(line);
}

/** The template's outline, shaded like the bust adjustment's, under its guides. */
function drawShape(group: paper.Group, shape: paper.Path) {
  const scope = Engine.paperScope!;
  shape.fillColor = guideTint(0.38);
  shape.strokeColor = new scope.Color(GUIDE_BLUE);
  shape.strokeWidth = 1.2;
  shape.dashArray = [4, 4];
  shape.strokeScaling = false;
  shape.data = { isHelper: true };
  group.addChild(shape);
}

/**
 * What the spread does at each cut: the gap (or overlap) between the sleeve's two sides below
 * the bicep line, between the cap's two halves above it, and along the bicep line each side.
 * Only the one below is labelled with how much.
 */
function drawGaps(group: paper.Group, p: BicepPlan) {
  const { centre, down, out, moves } = p;
  const at = (part: number, pt: paper.Point) => moves[part].transform(pt);
  const hem = marks!.hem;
  const wedge = (corners: paper.Point[], overlap: boolean, labelled = false) => addSpreadWedge(group, corners, overlap, labelled);
  const lowerGap = at(LOWER_LEFT, centre).subtract(at(LOWER_RIGHT, centre)).dot(out);
  wedge([at(LOWER_LEFT, centre), at(LOWER_LEFT, hem), at(LOWER_RIGHT, hem), at(LOWER_RIGHT, centre)], lowerGap < 0, true);
  const capGap = at(UPPER_LEFT, centre).subtract(at(UPPER_RIGHT, centre)).dot(out);
  wedge([p.movedHinges.cap, at(UPPER_LEFT, centre), at(UPPER_RIGHT, centre)], capGap < 0);
  for (const [upper, lower, hinge] of [[UPPER_LEFT, LOWER_LEFT, p.hinges.left], [UPPER_RIGHT, LOWER_RIGHT, p.hinges.right]] as const) {
    const open = at(lower, centre).subtract(at(upper, centre)).dot(down);
    wedge([at(lower, hinge), at(upper, centre), at(lower, centre)], open < 0);
  }
}

/** The template (or the marks on the piece), its cuts and hinges, the gaps, and what it does to the cap. */
function drawHelpers(original: paper.Layer | null, altered: paper.Layer | null) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  clearHelpers();
  if (!marks) return;
  const group = getHelperGroup();
  const spread = amountPx() !== 0 && !!plan;
  const shape = templateShape(marks);
  if (spread) {
    renderOriginalGhost();
  } else if (shape) {
    drawShape(group, shape);
    drawTemplateButtons(group, shape.bounds);
  }
  const middle = MARK_ORDER.reduce((sum, key) => sum.add(marks![key]), new scope.Point(0, 0)).divide(MARK_ORDER.length);
  const below = new scope.Point(middle.x, (shape?.bounds.bottom ?? Math.max(...MARK_ORDER.map((k) => marks![k].y))) + 44 / zoom);
  const fits = plan ?? (marksFit && marks ? bicepPlan(marks, 0, alterState.seamAllowancePx) : null);
  if (fits) {
    const p = plan ?? fits;
    const { hinges, centre, down, moves } = p;
    const at = (part: number, pt: paper.Point) => moves[part].transform(pt);
    if (spread) {
      drawGaps(group, p);
    } else {
      drawLine(group, marks.hem, hinges.cap);
      drawLine(group, hinges.left, hinges.right);
    }
    // Where each cut stops at the seam line, where the hinges are now.
    addHingeMarker(group, p.movedHinges.cap, p.movedHinges.cap.subtract(down), p.movedHinges.cap.add(down));
    addHingeMarker(group, at(LOWER_LEFT, hinges.left), at(LOWER_LEFT, marks.left), at(LOWER_LEFT, centre));
    addHingeMarker(group, at(LOWER_RIGHT, hinges.right), at(LOWER_RIGHT, marks.right), at(LOWER_RIGHT, centre));
  }
  // What it says, under the template: what to do, or what the spread does to the cap.
  const notes: string[] = [];
  if (spread && plan) {
    const note = (key: string, px: number) => notes.push(t(key).replace("{amount}", lengthText(Math.abs(px))));
    if (!keepCapHeight && Math.abs(plan.capDrop) > 0.5) note(plan.capDrop > 0 ? "Bicep.capLower" : "Bicep.capHigher", plan.capDrop);
    const longer = original && altered ? capSeamLonger(original, altered) : null;
    if (longer !== null && Math.abs(longer) > 0.5) note(longer > 0 ? "Bicep.capSeamLonger" : "Bicep.capSeamShorter", longer);
  } else if (onPiece && !plan) {
    notes.push(t(marksFit ? "Bicep.tooMuch" : "Bicep.marksDontFit"));
  }
  notes.forEach((note, i) => addHaloText(group, below.add(new scope.Point(0, (16 * i) / zoom)), note, 10));
  // Each mark's name outside the sleeve, away from its middle, so they don't run into each other;
  // the cap's inside it, clear of the template's buttons above it.
  for (const key of MARK_ORDER) {
    const away = marks[key].subtract(middle);
    let offset = away.length > 1e-6 ? away.normalize(key === "cap" ? -18 : 18) : new scope.Point(0, -14);
    // An underarm's name out to the side and towards the hem, clear of its seam allowance mark.
    const towardHem = marks.hem.subtract(marks.cap);
    if ((key === "left" || key === "right") && towardHem.length > 1e-6) {
      const side = marks[key].subtract(key === "left" ? marks.right : marks.left);
      if (side.length > 1e-6) offset = side.normalize(26).add(towardHem.normalize(14));
    }
    addMark(group, marks[key], key, t(key === "left" || key === "right" ? "Bicep.underarm" : `Bicep.${key}`), GUIDE_BLUE, offset.add(new scope.Point(0, 3)));
  }
  group.bringToFront();
}

/** Whether the marks were all on the sleeve when it was last worked out. */
let onPiece = false;
/**
 * The marks are as they were saved, on the sleeve: they count as on it even when a step before
 * this one has changed the piece under them, until one's moved.
 */
let asSaved = false;

function refresh() {
  if (!Engine.paperScope?.project || alterState.mode !== "bicep_adjustment") return;
  const { origLayer, alteredLayer } = resetAlteredLayer();
  onPiece = asSaved || marksOnPiece();
  // The piece isn't changed until the template's marks are all on it.
  plan = marks && onPiece ? bicepPlan(marks, amountPx(), alterState.seamAllowancePx) : null;
  marksFit = !!plan || (!!marks && onPiece && !!bicepPlan(marks, 0, alterState.seamAllowancePx));
  if (plan && alteredLayer && amountPx() !== 0) {
    // The cap and hem as one line each before they're cut, so each is smoothed as one.
    for (const at of [marks!.cap, marks!.hem]) seamNear(linesOf(alteredLayer), at, true);
    moveParts(alteredLayer, { ...plan, stays: (item) => isGrainPart(item), overlaps: amountPx() < 0 });
    trueSeams(alteredLayer, origLayer, plan);
  }
  drawHelpers(origLayer, alteredLayer);
}

/** A piece's lines, as cut and drawn (not its grainline, notches or the guides). */
function linesOf(layer: paper.Layer): paper.Path[] {
  return layer.getItems({
    class: Engine.paperScope!.Path,
    match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper && !isGrainPart(i) && !i.data?.isNotch && !i.parent?.data?.isNotch && (i as paper.Path).length > 1,
  }) as paper.Path[];
}

/**
 * The seam at `pt` (within half an inch) as one line, with the pieces it's drawn in joined (a cap
 * drawn in two halves, broken at its notch). It starts from the line nearest `pt` that shows (the
 * longest, of lines as near), so not a notch or a line across it. On the piece being changed
 * (`inPlace`) the pieces are swapped for it; otherwise it's a copy.
 */
function seamNear(lines: paper.Path[], pt: paper.Point, inPlace = false): paper.Path | null {
  const distance = (line: paper.Path) => line.getNearestPoint(pt).getDistance(pt);
  const line = lines
    .filter((l) => shownOnPiece(l) && distance(l) < 48)
    .sort((a, b) => Math.round(distance(a) / 2) - Math.round(distance(b) / 2) || b.length - a.length)[0];
  if (!line) return null;
  const { path, used } = chainOf(line, lines);
  if (!inPlace) return path;
  if (used.length === 1) return line;
  path.insertAbove(line);
  used.forEach((u) => u.remove());
  return path;
}

/** Eases from nought to one, flat at both ends. */
const ease = (t: number) => t * t * (3 - 2 * t);

/**
 * Lays the cap as it was over the spread sleeve's, as the tutorial does (keeping the cap's
 * height): the same at the top, easing out to the spread sleeve's at each underarm.
 */
function overlayCap(capLine: paper.Path, original: paper.Path, cap: paper.Point, left: paper.Point, right: paper.Point) {
  const N = 48;
  const m = marks!;
  const was = halvesAlong(original, m.left, m.cap, m.right, N);
  const now = halvesAlong(capLine, left, cap, right, N);
  if (!was || !now) return;
  const blend = (a: paper.Point, b: paper.Point, w: number) => a.multiply(1 - w).add(b.multiply(w));
  // The cap as it was over the top half of each side; easing out to the spread sleeve below that.
  const weight = (t: number) => ease(Math.min(1, t * 2));
  const points = [
    ...now[0].map((pt, i) => blend(pt, was[0][i], weight(i / N))),
    ...now[1].slice(1).map((pt, i) => blend(pt, was[1][i + 1], weight(1 - (i + 1) / N))),
  ];
  points[0] = left.clone();
  points[points.length - 1] = right.clone();
  const line = new Engine.paperScope!.Path({ segments: points, insert: false });
  line.simplify(0.75);
  replaceStretch(capLine, left, cap, right, line);
}

/**
 * Trues the sleeve once it's spread, as it's done by hand: the cap smoothed over its top where
 * its halves meet (or, keeping its height, the cap as it was laid over it), and the hem smoothed
 * across the gap or overlap.
 */
function trueSeams(layer: paper.Layer, original: paper.Layer | null, p: BicepPlan) {
  const m = marks!;
  const at = (part: number, pt: paper.Point) => p.moves[part].transform(pt);
  const cap = p.moves[p.partAt(m.cap)].transform(m.cap);
  const capLine = seamNear(linesOf(layer), cap, true);
  const [left, right] = [at(LOWER_LEFT, m.left), at(LOWER_RIGHT, m.right)];
  if (capLine) {
    const was = original ? seamNear(linesOf(original), m.cap) : null;
    if (keepCapHeight && was) {
      overlayCap(capLine, was, cap, left, right);
    } else {
      // Over the top, a quarter of the way down each side (at most 1½ in).
      const half = (lengthAlong(capLine, left, cap, right) ?? 0) / 2;
      smoothAcross(capLine, cap, Math.min(144, half * 0.5));
    }
  }
  const [hemLeft, hemRight] = [at(LOWER_LEFT, m.hem), at(LOWER_RIGHT, m.hem)];
  const hemMiddle = hemLeft.add(hemRight).divide(2);
  const hemLine = seamNear(linesOf(layer), hemMiddle, true);
  if (hemLine) smoothAcross(hemLine, hemMiddle, hemLeft.getDistance(hemRight) / 2 + 36);
}

/** Moves every mark (the template moved, turned or flipped), off the piece until it's let go. */
function moveMarks(to: (p: paper.Point) => paper.Point) {
  if (!marks) return;
  asSaved = false;
  for (const key of MARK_ORDER) marks[key] = to(marks[key]);
  drawHelpers(layerNamed(alterState.originalLayerName), layerNamed(alterState.alteredLayerName));
}

const toXY = (p: paper.Point): XY => ({ x: p.x, y: p.y });

function settings(): BicepSettings | null {
  if (!marks) return null;
  return {
    marks: { cap: toXY(marks.cap), hem: toXY(marks.hem), left: toXY(marks.left), right: toXY(marks.right) },
    amount: alterState.spreadAmount,
    unit: alterState.spreadUnit,
    direction: alterState.spreadDirection,
    keepCapHeight,
    seamAllowance: alterState.seamAllowanceStr,
    seamAllowanceUnit: alterState.seamAllowanceUnit,
  };
}

export const bicepAdjustment: AlterationDef<BicepSettings> = {
  version: 1,
  start(saved) {
    const scope = Engine.paperScope!;
    alterState.spreadDirection = saved?.direction ?? "add";
    if (saved) {
      const p = (k: BicepMark) => new scope.Point(saved.marks[k].x, saved.marks[k].y);
      marks = { cap: p("cap"), hem: p("hem"), left: p("left"), right: p("right") };
      alterState.spreadAmount = saved.amount;
      alterState.spreadUnit = saved.unit;
      keepCapHeight = saved.keepCapHeight;
      useSeamAllowance(saved.seamAllowance, saved.seamAllowanceUnit);
      asSaved = true;
    } else {
      asSaved = false;
      marks = placedTemplate();
      alterState.spreadAmount = 0;
      keepCapHeight = false;
    }
    refresh();
  },
  refresh,
  isReady: () => !!plan && alterState.spreadAmount > 0,
  current: settings,
  finish() {
    refresh();
    const piece = layerNamed(alterState.alteredLayerName);
    const saved = settings();
    if (!piece || !saved || !plan || alterState.spreadAmount <= 0) return null;
    return { pieces: [piece], settings: saved };
  },
  reset() {
    marks = null;
    plan = null;
    marksFit = false;
    onPiece = false;
    asSaved = false;
    keepCapHeight = false;
  },
  template: {
    // Shown (to move, turn and flip) until it's spread.
    area: () => (marks && !(plan && amountPx() !== 0) ? templateShape(marks) : null),
    move: (delta) => moveMarks((p) => p.add(delta)),
    turn: (degrees, centre) => moveMarks((p) => p.rotate(degrees, centre)),
    flip: (upAndDown) => {
      const centre = marks && templateShape(marks)?.bounds.center;
      if (centre) moveMarks((p) => (upAndDown ? new Engine.paperScope!.Point(p.x, 2 * centre.y - p.y) : new Engine.paperScope!.Point(2 * centre.x - p.x, p.y)));
    },
    // Marks let go of near the sleeve's outline go onto it.
    settle: () => {
      if (!marks) return;
      for (const key of MARK_ORDER) marks[key] = snapped(marks[key]);
      refresh();
    },
  },
  drawGuides: () => drawHelpers(layerNamed(alterState.originalLayerName), layerNamed(alterState.alteredLayerName)),
  handles: () => (marks ? MARK_ORDER.map((key) => ({ key, point: marks![key] })) : []),
  moveHandle(key, pt) {
    if (!marks || !(key in marks)) return;
    asSaved = false;
    marks[key as BicepMark] = snapped(pt);
    refresh();
  },
  summary: (s) => t(s.direction === "remove" ? "Bicep.smallAmount" : "Bicep.fullAmount").replace("{amount}", `${formatFractionOrDecimal(s.amount, s.unit, 16)} ${s.unit}`),
};

export function bicepKeepsCapHeight(): boolean {
  return keepCapHeight;
}

export function setBicepKeepCapHeight(on: boolean) {
  keepCapHeight = on;
  refresh();
}

