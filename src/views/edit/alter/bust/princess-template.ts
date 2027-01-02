/**
 * A princess seam's two templates, each shaped like its piece (to the armhole or the shoulder):
 *
 * - The side front: its panel seam's waist and top, the waist at the side seam, and the bust point
 *   (the bust template's waistCenter, armholePoint5, waistSide and apex).
 * - The centre front: its panel seam's waist and top.
 *
 * They start side by side, panel seams facing, as on the body. Each shape follows its marks, and
 * the marks snap to the piece's edge (and its corners). Once there's an adjustment the shapes go,
 * leaving the marks to drag.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import { alterState, clearHelpers, getHelperGroup } from "../state";
import { renderOriginalGhost, templateRoom } from "../utils";
import { resetCentreFront } from "../centre-front";
import { layerNamed } from "../dart-geometry";
import { heldOutline } from "../held-piece";
import { freshPiece } from "./princess-sizes";
import { addMark, guideTint, PIECE_TINTS } from "../draw";
import { placedMarks } from "./placed-marks";
import { drawTemplateButtons } from "../template-buttons";
import { flippedAbout } from "../template-marks";
import type { TemplateOps } from "../registry";

/** A point of a template's outline, in inches, and whether the outline curves through it. */
type Corner = readonly [number, number];
type Curve = readonly [number, number, "c"];
type OutlinePoint = Corner | Curve;

/**
 * A template: x across from the panel seam (towards the side seam, or the centre front), y down
 * from the top of the bodice, in inches. Its waist is at the bottom.
 */
interface Shape {
  waist: Corner;
  top: Corner;
  outline: OutlinePoint[];
}

interface SideFrontShape extends Shape {
  side: Corner;
  apex: Corner;
}

/** The bodice's height, shoulder to waist, that both templates sit in (their waists level). */
const HEIGHT = 17.5;

const SIDE_FRONT: Record<"armhole" | "shoulder", SideFrontShape> = {
  armhole: {
    waist: [0.9, 17.5],
    top: [2.3, 5],
    side: [6.5, 17.5],
    apex: [1.4, 10.6],
    outline: [[2.3, 5], [3.3, 6.6, "c"], [4.6, 7.9, "c"], [6.5, 8.4], [6.5, 17.5], [0.9, 17.5], [0.7, 14, "c"], [0.5, 10.6, "c"], [1.2, 7.5, "c"]],
  },
  shoulder: {
    waist: [0.9, 17.5],
    top: [1.6, 1.5],
    side: [6.5, 17.5],
    apex: [1.4, 10.7],
    outline: [[1.6, 1.5], [3.1, 1.8], [3.3, 4, "c"], [4.2, 6.8, "c"], [5.3, 7.9, "c"], [6.5, 8.3], [6.5, 17.5], [0.9, 17.5], [0.7, 14, "c"], [0.4, 10.7, "c"], [1.0, 6.5, "c"]],
  },
};

const CENTRE_FRONT: Record<"armhole" | "shoulder", Shape> = {
  armhole: {
    waist: [0.6, 17.5],
    top: [0.3, 6.2],
    outline: [[0.3, 6.2], [0.1, 10.5, "c"], [0.4, 14, "c"], [0.6, 17.5], [7.5, 17.5], [7.5, 3.2], [6.2, 2.8, "c"], [5.1, 1.6, "c"], [4.6, 0], [1.5, 0.9], [1.1, 3.3, "c"], [0.6, 5.2, "c"]],
  },
  shoulder: {
    waist: [0.6, 17.5],
    top: [2.6, 0.5],
    outline: [[2.6, 0.5], [1.4, 5, "c"], [0.4, 10, "c"], [0.5, 14, "c"], [0.6, 17.5], [7.5, 17.5], [7.5, 3.2], [6.2, 2.8, "c"], [5.1, 1.6, "c"], [4.6, 0]],
  },
};

const kind = () => (alterState.bustPatternType === "princess_shoulder" ? "shoulder" : "armhole");

/** The marks that sit on the side front's edge, and the bust point inside it. */
const SIDE_FRONT_MARKS = ["waistCenter", "armholePoint5", "waistSide", "apex"] as const;
const CENTRE_FRONT_MARKS = ["cfSeamWaist", "cfSeamTop"] as const;
type PrincessMark = (typeof SIDE_FRONT_MARKS)[number] | (typeof CENTRE_FRONT_MARKS)[number];

export function isPrincessMark(name: string): name is PrincessMark {
  return (SIDE_FRONT_MARKS as readonly string[]).includes(name) || (CENTRE_FRONT_MARKS as readonly string[]).includes(name);
}

const point = ([x, y]: readonly [number, number]) => new Engine.paperScope!.Point(x, y);

/**
 * Puts both templates in the clear part of the screen (or `box`), side by side with their panel
 * seams facing, the side front's side seam the way the bust template's was. With a `scale` they're
 * true size in inches (times it), smaller only when that wouldn't fit; without, as big as fits.
 */
export function placePrincessTemplates(box?: paper.Rectangle, scale?: number) {
  const scope = Engine.paperScope!;
  const tpl = alterState.bustTemplate;
  if (!tpl) return;
  placedMarks.clear();
  alterState.cfTemplateSide = null;
  const area = box ?? templateRoom();
  const side = tpl.waistSide.subtract(tpl.waistCenter).normalize();
  let down = new scope.Point(-side.y, side.x);
  if (down.dot(tpl.waistCenter.subtract(tpl.apex)) < 0) down = down.multiply(-1);
  const span = (dir: paper.Point) => Math.abs(dir.x) * area.width + Math.abs(dir.y) * area.height;
  const fit = 0.9 * Math.min(span(down) / HEIGHT, span(side) / 17.5);
  const k = scale === undefined ? fit : Math.min(96 * scale, fit);
  const sf = SIDE_FRONT[kind()];
  const cf = CENTRE_FRONT[kind()];
  // Across from the middle: the side front one way, the centre front the other, a little apart.
  const at = (x: number, y: number, towards: paper.Point) => area.center.add(towards.multiply((x + 1) * k)).add(side.multiply(0.5 * k)).add(down.multiply((y - HEIGHT / 2) * k));
  tpl.waistCenter = at(...sf.waist, side);
  tpl.armholePoint5 = at(...sf.top, side);
  tpl.waistSide = at(...sf.side, side);
  tpl.apex = at(...sf.apex, side);
  tpl.waistSlashStart = tpl.waistCenter.clone();
  tpl.waistSlashEnd = tpl.waistSide.clone();
  alterState.waistCutStart = tpl.waistCenter.clone();
  alterState.waistCutEnd = tpl.waistSide.clone();
  alterState.cfSeamWaist = at(...cf.waist, side.multiply(-1));
  alterState.cfSeamTop = at(...cf.top, side.multiply(-1));
}

/** The cutting line a mark goes on, as the piece was: the side front's, or the centre front's once it's chosen. Found once a drag. */
function outlineFor(name: PrincessMark): paper.Path | null {
  const onCentre = (CENTRE_FRONT_MARKS as readonly string[]).includes(name);
  const original = layerNamed(onCentre ? alterState.cfOriginalLayerName : alterState.originalLayerName);
  if (!original) return null;
  return heldOutline(original, () => ((onCentre ? resetCentreFront() : freshPiece())?.outline.clone({ insert: false }) as paper.Path | undefined) ?? null);
}

/** How near (on screen) a mark snaps onto the piece's edge, and onto a corner of it. */
const SNAP_EDGE = 16;
const SNAP_CORNER = 10;

/** Where a mark dropped at `pt` goes: onto the edge if it's close, and a corner if that's closer. */
function snap(name: PrincessMark, pt: paper.Point): paper.Point {
  if (name === "apex") return pt.clone();
  const outline = outlineFor(name);
  if (!outline) return pt.clone();
  const zoom = Engine.settings?.zoom || 1;
  const corner = outline.segments.map((s) => s.point).find((p) => p.getDistance(pt) < SNAP_CORNER / zoom);
  if (corner) return corner.clone();
  const onEdge = outline.getNearestPoint(pt);
  return onEdge.getDistance(pt) < SNAP_EDGE / zoom ? onEdge : pt.clone();
}

/**
 * A mark dragged. Moving the side front's panel seam ends brings its other marks with them
 * (until they've been put somewhere themselves).
 */
export function movePrincessMark(name: PrincessMark, pt: paper.Point) {
  const tpl = alterState.bustTemplate;
  if (!tpl) return;
  const at = snap(name, pt);
  placedMarks.add(name);
  if (name === "cfSeamWaist" || name === "cfSeamTop") {
    alterState[name] = at;
    // Put on the piece, it's over the piece again, however it was turned.
    if (centreFrontOnPiece()) alterState.cfTemplateSide = null;
    return;
  }
  if (name === "waistCenter" || name === "armholePoint5") {
    const [w0, t0] = [tpl.waistCenter, tpl.armholePoint5];
    const [w1, t1] = name === "waistCenter" ? [at, t0] : [w0, at];
    const before = t0.subtract(w0);
    const after = t1.subtract(w1);
    if (before.length > 1e-6 && after.length > 1e-6) {
      const turn = after.angle - before.angle;
      const scale = after.length / before.length;
      const follow = (p: paper.Point) => w1.add(p.subtract(w0).rotate(turn, new Engine.paperScope!.Point(0, 0)).multiply(scale));
      if (!placedMarks.has("waistSide")) tpl.waistSide = follow(tpl.waistSide);
      if (!placedMarks.has("apex")) tpl.apex = follow(tpl.apex);
    }
  }
  tpl[name] = at;
  tpl.waistSlashStart = tpl.waistCenter.clone();
  tpl.waistSlashEnd = tpl.waistSide.clone();
  alterState.waistCutStart = tpl.waistCenter.clone();
  alterState.waistCutEnd = tpl.waistSide.clone();
  // The template as placed, which is what's saved (and opened again), has the marks where they are too.
  const base = alterState.baseBustTemplate;
  if (base) {
    for (const key of ["apex", "waistCenter", "waistSide", "armholePoint5", "shoulderPoint", "waistSlashStart", "waistSlashEnd"] as const) {
      base[key] = tpl[key].clone();
    }
  }
}

/** The template's outline, curving where it should, in inches. */
function outlinePath(outline: OutlinePoint[]): paper.Path {
  const path = new Engine.paperScope!.Path({ segments: outline.map((p) => point([p[0], p[1]])), closed: true, insert: false });
  outline.forEach((p, i) => {
    if (p.length === 3) path.segments[i].smooth({ type: "catmull-rom" });
  });
  return path;
}

/** How near the piece's edge a panel seam's marks are to count as put on it (an inch). */
const ON_EDGE = 96;

/** Maps a shape's points to where three of its points (`from`) are on the screen (`to`). */
function fitThrough(from: [paper.Point, paper.Point, paper.Point], to: [paper.Point, paper.Point, paper.Point]): paper.Matrix | null {
  const scope = Engine.paperScope!;
  const a = from[1].subtract(from[0]);
  const b = from[2].subtract(from[0]);
  const den = a.x * b.y - a.y * b.x;
  if (Math.abs(den) < 1e-9) return null;
  const c = to[1].subtract(to[0]);
  const d = to[2].subtract(to[0]);
  // The matrix taking a to c and b to d.
  const inv = [b.y / den, -b.x / den, -a.y / den, a.x / den];
  const m = new scope.Matrix(c.x * inv[0] + d.x * inv[2], c.y * inv[0] + d.y * inv[2], c.x * inv[1] + d.x * inv[3], c.y * inv[1] + d.y * inv[3], 0, 0);
  const shift = to[0].subtract(m.transform(from[0]));
  return new scope.Matrix(m.a, m.b, m.c, m.d, shift.x, shift.y);
}

/** The centre front's own piece's box, once it's chosen and both its marks are on it, or near it. */
function centreFrontOnPiece(): paper.Rectangle | null {
  const { cfSeamWaist, cfSeamTop } = alterState;
  const piece = Engine.paperScope!.project.layers.find((l) => l.name === alterState.cfOriginalLayerName)?.bounds;
  return piece && [cfSeamWaist, cfSeamTop].every((mark) => mark && piece.expand(2 * ON_EDGE).contains(mark)) ? piece : null;
}

/**
 * Which side of its panel seam (waist to top) the centre front's template is on. Once its marks are on the piece
 * it's over the piece; until then it's away from the side front's side seam, as on the body. Turned over, it stays
 * the way it was put.
 */
function centreFrontSide(waist: paper.Point, top: paper.Point): number {
  if (alterState.cfTemplateSide !== null) return alterState.cfTemplateSide;
  const tpl = alterState.bustTemplate!;
  const piece = centreFrontOnPiece();
  const inward = piece
    ? top.subtract(waist).cross(piece.center.subtract(waist))
    : -tpl.armholePoint5.subtract(tpl.waistCenter).cross(tpl.waistSide.subtract(tpl.waistCenter));
  return inward >= 0 ? 1 : -1;
}

/** The centre front's template between its marks: turned and sized to them. */
function centreFrontFit(shape: Shape, waist: paper.Point, top: paper.Point): paper.Matrix | null {
  const along = top.subtract(waist);
  if (along.length < 1e-6) return null;
  const across = new Engine.paperScope!.Point(-along.y, along.x);
  const third = waist.add(across.multiply(centreFrontSide(waist, top)));
  const w = point(shape.waist);
  const t0 = point(shape.top);
  const lAlong = t0.subtract(w);
  const lAcross = new Engine.paperScope!.Point(-lAlong.y, lAlong.x);
  // The layout's own "across" points into the piece (towards the centre front) when x grows.
  const lThird = w.add(lAcross.x >= 0 ? lAcross : lAcross.multiply(-1));
  return fitThrough([w, t0, lThird], [waist, top, third]);
}

/** Each template's shape, as drawn. */
type Side = "side" | "centre";

/** A template's shape as it's drawn, or null when it isn't: there's an adjustment, or it has no centre front. */
export function princessShape(side: Side): paper.Path | null {
  return (alterState.helperGroup?.children.find((c) => c.data?.princessShape === side) as paper.Path | undefined) ?? null;
}

/** The side front's been turned over by itself: the centre front's template stays the way it was. */
export function keepCentreFrontSide() {
  const { cfSeamWaist, cfSeamTop } = alterState;
  if (cfSeamWaist && cfSeamTop) alterState.cfTemplateSide = centreFrontSide(cfSeamWaist, cfSeamTop);
}

/** Moves the centre front's template, by where each of its marks goes. */
function moveCentreFront(to: (p: paper.Point) => paper.Point, turnedOver = false) {
  const { cfSeamWaist, cfSeamTop } = alterState;
  if (!cfSeamWaist || !cfSeamTop) return;
  keepCentreFrontSide();
  if (turnedOver) alterState.cfTemplateSide! *= -1;
  alterState.cfSeamWaist = to(cfSeamWaist);
  alterState.cfSeamTop = to(cfSeamTop);
  drawPrincessTemplates(false);
}

/** The centre front's template's Move, Turn and Flip buttons. The side front's are the bust template's own (init.ts). */
export const centreFrontTemplate: Omit<TemplateOps, "settle"> = {
  area: () => princessShape("centre"),
  move: (delta) => moveCentreFront((p) => p.add(delta)),
  turn: (degrees, centre) => moveCentreFront((p) => p.rotate(degrees, centre)),
  flip: (upAndDown) => {
    const centre = princessShape("centre")?.bounds.center;
    if (centre) moveCentreFront(flippedAbout(centre, upAndDown), true);
  },
};

/** Room beside a template for its top mark's name, on screen. */
const NAME_ROOM = 18;

function drawShape(group: paper.Group, side: Side, outline: OutlinePoint[], fit: paper.Matrix | null) {
  if (!fit) return;
  const color = PIECE_TINTS[side === "side" ? 0 : 1];
  const scope = Engine.paperScope!;
  const path = outlinePath(outline);
  path.transform(fit);
  path.strokeColor = new scope.Color(color);
  path.dashArray = [6, 4];
  path.strokeWidth = 1.2;
  path.strokeScaling = false;
  path.fillColor = guideTint(0.08, color);
  path.data = { isHelper: true, princessShape: side };
  group.addChild(path);
}

/**
 * Both templates, with their marks: the shapes until there's an adjustment, then the marks alone
 * (still to drag).
 */
export function drawPrincessTemplates(adjusted: boolean) {
  const tpl = alterState.bustTemplate;
  if (!Engine.paperScope || !tpl) return;
  clearHelpers();
  renderOriginalGhost();
  const group = getHelperGroup();
  const sf = SIDE_FRONT[kind()];
  const cf = CENTRE_FRONT[kind()];
  if (!adjusted) {
    drawShape(group, "side", sf.outline, fitThrough([point(sf.waist), point(sf.top), point(sf.side)], [tpl.waistCenter, tpl.armholePoint5, tpl.waistSide]));
    if (alterState.cfSeamWaist && alterState.cfSeamTop) drawShape(group, "centre", cf.outline, centreFrontFit(cf, alterState.cfSeamWaist, alterState.cfSeamTop));
  }
  const label = (key: string) => (adjusted ? "" : t(key));
  addMark(group, tpl.apex, "apex", label("Bust.marks.apex"), PIECE_TINTS[0]);
  addMark(group, tpl.waistCenter, "waistCenter", label("Bust.marks.waistPanel"), PIECE_TINTS[0]);
  addMark(group, tpl.armholePoint5, "armholePoint5", label("Bust.marks.panelTop"), PIECE_TINTS[0]);
  addMark(group, tpl.waistSide, "waistSide", label("Bust.marks.waistSide"), PIECE_TINTS[0]);
  if (alterState.cfSeamWaist) addMark(group, alterState.cfSeamWaist, "cfSeamWaist", label("Bust.marks.waistPanel"), PIECE_TINTS[1]);
  if (alterState.cfSeamTop) addMark(group, alterState.cfSeamTop, "cfSeamTop", label("Bust.marks.panelTop"), PIECE_TINTS[1]);
  // Each template's own buttons, as it goes on its own piece.
  const [side, centre] = [princessShape("side")?.bounds, princessShape("centre")?.bounds];
  if (side) drawTemplateButtons(group, side, NAME_ROOM, { other: centre });
  if (centre) drawTemplateButtons(group, centre, NAME_ROOM, { other: side, second: true });
}

/** Whether a panel seam's marks are both on the piece's edge, or near it (to measure it). */
export function onEdge(outline: paper.Path, ...marks: paper.Point[]): boolean {
  return marks.every((m) => outline.getNearestPoint(m).getDistance(m) < ON_EDGE);
}
