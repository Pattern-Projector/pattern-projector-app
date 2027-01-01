import * as Engine from "@/views/edit/engine";
import { INK_KEY } from "@/views/edit/engine/ink";
import { t } from "@/lib/i18n";
import { alterState, getHelperGroup } from "./state";
import { formatFractionOrDecimal } from "./utils";

/** The alteration guides' colours: lines and handles, and the text on them. */
export const GUIDE_BLUE = INK_KEY;
export const LABEL_INK = "#1f3f60";
/** A guide drawn where it can't be used, such as a cut that bends outside the piece. */
export const GUIDE_WARN = "#dc2626";
/** Two pieces made from one, told apart: the first in the key colour, the second in amber. */
export const PIECE_TINTS = [INK_KEY, "#d97706"] as const;
const FONT = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";

/** A see-through fill from one of the alteration guide colours. */
export function guideTint(alpha: number, hex = GUIDE_BLUE): paper.Color {
  const c = new Engine.paperScope!.Color(hex);
  c.alpha = alpha;
  return c;
}

/** Text on the pattern with a white halo behind it, so it reads over the lines. Its size is in screen pixels. */
export function addHaloText(
  group: paper.Group,
  at: paper.Point,
  content: string,
  size: number,
  color = LABEL_INK,
  justification: "center" | "left" | "right" = "center",
): paper.PointText {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const make = (halo: boolean) => {
    const text = new scope.PointText(at);
    text.content = content;
    text.fillColor = new scope.Color(halo ? "#ffffff" : color);
    if (halo) {
      text.strokeColor = new scope.Color("#ffffff");
      text.strokeWidth = 3 / zoom;
    }
    text.fontSize = size / zoom;
    text.fontFamily = FONT;
    text.fontWeight = "bold";
    text.justification = justification;
    text.data = { isHelper: true };
    group.addChild(text);
    return text;
  };
  make(true);
  return make(false);
}

/**
 * Where a cut hinges: the seam line, the seam allowance in from the edge towards the far end of
 * the cut (but never more than most of the way there), so the piece turns about the stitching.
 */
export function insetHinge(edge: paper.Point, towards: paper.Point, seamAllowancePx = alterState.seamAllowancePx): paper.Point {
  if (seamAllowancePx <= 0) return edge.clone();
  const dir = towards.subtract(edge);
  if (dir.length < 1e-3) return edge.clone();
  return edge.add(dir.normalize(Math.min(seamAllowancePx, dir.length * 0.7)));
}

/** A tick across the cut at its hinge, marked SA: the cut stops at the seam line, not the edge. */
export function addHingeMarker(group: paper.Group, hinge: paper.Point, edge: paper.Point, towards: paper.Point) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const dir = towards.subtract(edge);
  if (dir.length < 1e-3) return;
  const norm = new scope.Point(-dir.y, dir.x).normalize(8 / zoom);
  const tick = new scope.Path.Line(hinge.subtract(norm), hinge.add(norm));
  const dot = new scope.Path.Circle(hinge, 3.5 / zoom);
  for (const mark of [tick, dot]) {
    mark.strokeColor = new scope.Color(GUIDE_BLUE);
    mark.strokeWidth = 1.5;
    mark.strokeScaling = false;
    mark.data = { isHelper: true };
    group.addChild(mark);
  }
  addHaloText(group, hinge.add(norm.multiply(1.5)), "SA", 8);
}

/**
 * The gap a spread opens (or the overlap it takes in), shaded, with how much on it: white for a
 * spread, shaded blue for an overlap.
 */
export function addSpreadWedge(group: paper.Group, corners: paper.Point[], remove: boolean, labelled = true): paper.Path {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const wedge = new scope.Path(corners);
  wedge.closed = true;
  wedge.fillColor = remove ? guideTint(0.45) : new scope.Color("#ffffff");
  wedge.strokeColor = new scope.Color(GUIDE_BLUE);
  wedge.strokeWidth = 1;
  wedge.strokeScaling = false;
  wedge.dashArray = [2, 2];
  wedge.data = { isHelper: true };
  group.addChild(wedge);
  if (!labelled) return wedge;

  const unit = alterState.spreadUnit;
  const label = new scope.PointText(wedge.bounds.center);
  label.content = `${formatFractionOrDecimal(alterState.spreadAmount, unit)} ${unit} ${remove ? t("Common.overlap") : t("Edit.spread")}`;
  label.fillColor = new scope.Color(remove ? "#ffffff" : GUIDE_BLUE);
  label.fontSize = 11 / zoom;
  label.fontFamily = FONT;
  label.fontWeight = "bold";
  label.justification = "center";
  if (wedge.bounds.height > wedge.bounds.width * 1.5) label.rotation = 90;
  label.data = { isHelper: true };
  group.addChild(label);
  return wedge;
}

/**
 * Says the piece's cutting line can't be found, in the middle of the piece, for the alterations that
 * need one: with no line, their marks have nothing to go on. Returns whether it was said.
 */
export function sayNoCuttingLine(outline: paper.PathItem | null): boolean {
  const piece = Engine.paperScope?.project.layers.find((l) => l.name === alterState.alteredLayerName);
  if (outline || !piece) return false;
  const { center } = Engine.getLayerContentBounds(piece) ?? Engine.paperScope!.view.bounds;
  const line = new Engine.paperScope!.Point(0, 18 / (Engine.settings?.zoom || 1));
  addHaloText(getHelperGroup(), center, t("Edit.noCuttingLine"), 13, GUIDE_WARN).data.noCuttingLine = true;
  addHaloText(getHelperGroup(), center.add(line), t(canCleanUpFirst() ? "Edit.noCuttingLineCleanUp" : "Edit.noCuttingLineTry"), 11);
  return true;
}

/** Whether the piece being altered could be cleaned up first: it has no other alterations, and hasn't been cleaned up. */
export function canCleanUpFirst(): boolean {
  const { originalLayerName, stepPieceName, reopenedPieces } = alterState;
  const piece = Engine.paperScope?.project.layers.find((l) => l.name === originalLayerName);
  return !!piece && !stepPieceName && reopenedPieces.length === 0 && Engine.pieceWorthCleaningUp(piece);
}

/** Whether the alteration open says it can't find the piece's cutting line. */
export const lacksCuttingLine = () => !!alterState.helperGroup?.children.some((c) => c.data?.noCuttingLine);

/** A mark to drag, a ring with its name above it (or `labelAt` away from it, in screen pixels). */
export function addMark(group: paper.Group, at: paper.Point, name: string, label: string, color = GUIDE_BLUE, labelAt?: paper.Point) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const ring = new scope.Path.Circle(at, 6.5 / zoom);
  ring.strokeColor = new scope.Color(color);
  ring.strokeWidth = 2;
  ring.strokeScaling = false;
  ring.fillColor = new scope.Color(1, 1, 1, 0.01);
  ring.data = { isHelper: true, isBustHandle: name };
  group.addChild(ring);
  const offset = labelAt ?? new scope.Point(0, -14);
  addHaloText(group, at.add(offset.divide(zoom)), label, 10, color === GUIDE_BLUE ? LABEL_INK : color);
}

/** An arrow from the middle of a dart toward the leg it's pressed toward, halfway down it. */
export function addPressArrow(group: paper.Group, dart: { legs: [paper.Point, paper.Point]; tip: paper.Point }, press: 0 | 1) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const { legs, tip: point } = dart;
  const mid = legs[0].add(legs[1]).divide(2);
  const from = point.add(mid.subtract(point).multiply(0.5));
  const to = point.add(legs[press].subtract(point).multiply(0.5));
  const along = to.subtract(from);
  if (along.length <= 1e-6) return;
  const tip = from.add(along.normalize(Math.max(along.length, 14 / zoom)));
  const back = along.normalize(7 / zoom);
  const arrow = new scope.Path({
    segments: [from, tip, tip.subtract(back.rotate(30, new scope.Point(0, 0))), tip, tip.subtract(back.rotate(-30, new scope.Point(0, 0)))],
    strokeColor: GUIDE_BLUE,
    strokeWidth: 1.5,
    strokeScaling: false,
  });
  arrow.data = { isHelper: true };
  group.addChild(arrow);
}

/**
 * Moves a mark that's drawn (the first whose data `is` it) to a place, with its name, and nothing
 * else: it can keep up with a finger where working the piece out again can't. False if it isn't drawn.
 */
export function moveDrawnMark(is: (data: Record<string, unknown>) => boolean, to: paper.Point): boolean {
  const children = alterState.helperGroup?.children ?? [];
  const at = children.findIndex((c) => c.data && is(c.data));
  if (at < 0) return false;
  const by = to.subtract(children[at].bounds.center);
  children[at].translate(by);
  // Its name is drawn right after it (the halo, then the text).
  for (let i = at + 1; i < children.length && children[i].className === "PointText"; i++) children[i].translate(by);
  return true;
}
