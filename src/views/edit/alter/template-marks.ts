/** What the templates put on a piece by dragging their marks share: how a mark snaps onto the cutting line, whether they're all on it, and how the shape's drawn and flipped. */
import * as Engine from "@/views/edit/engine";
import { GUIDE_BLUE, guideTint } from "./draw";

/** How near the outline (on screen) a mark has to be dragged to snap onto it, and how near a corner to go to that. */
const SNAP_REACH_PX = 40;
const CORNER_SNAP_PX = 10;

/** Where a mark dragged to `pt` goes: onto the outline (a corner of it, when close) if it's near, or just there. */
export function snappedToLine(outline: paper.Path | null, pt: paper.Point): paper.Point {
  const zoom = Engine.settings?.zoom || 1;
  const near = outline?.getNearestPoint(pt);
  if (!outline || !near || near.getDistance(pt) > SNAP_REACH_PX / zoom) return pt.clone();
  const corner = outline.segments.find((s) => s.point.getDistance(near) < CORNER_SNAP_PX / zoom);
  return (corner ? corner.point : near).clone();
}

/** Whether every mark is on the outline (dragged onto it, or snapped there). */
export const allOnLine = (outline: paper.Path | null, marks: paper.Point[]): boolean =>
  !!outline && marks.every((pt) => outline.getNearestPoint(pt).getDistance(pt) < 0.5);

/** The template's outline, shaded, under its guides. */
export function drawTemplateShape(group: paper.Group, shape: paper.Path) {
  shape.fillColor = guideTint(0.38);
  shape.strokeColor = new Engine.paperScope!.Color(GUIDE_BLUE);
  shape.strokeWidth = 1.2;
  shape.dashArray = [4, 4];
  shape.strokeScaling = false;
  shape.data = { isHelper: true };
  group.addChild(shape);
}

/** Flips a point across the middle of a template: left to right, or up and down. */
export const flippedAbout = (centre: paper.Point, upAndDown: boolean) => (p: paper.Point): paper.Point =>
  upAndDown ? new Engine.paperScope!.Point(p.x, 2 * centre.y - p.y) : new Engine.paperScope!.Point(2 * centre.x - p.x, p.y);
