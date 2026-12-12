/**
 * Hovering over a line in Pen or Points: it's shown thicker, with a grab cursor, so it's clear
 * it can be dragged into a curve.
 */
import * as Engine from "@/views/edit/engine";
import { inkKey } from "../engine/ink";
import type { ToolContext } from "./drag";
import { bendableCurveAt, lineTolerance, type Bend } from "./hit-test";
import { putOnTop } from "./on-top";

export function createBendHover(ctx: ToolContext) {
  /** The line under the pointer, shown thicker. */
  let bendHighlight: paper.Path | null = null;
  let hoverBend: Bend | null = null;

  const showBendHighlight = (bend: Bend | null) => {
    bendHighlight?.remove();
    bendHighlight = null;
    if (!bend || !Engine.paperScope) return;
    const scope = Engine.paperScope;
    // The whole line, all its cubics.
    const curves = Engine.lineCurves(bend.path, bend.curve);
    const line = new scope.Path([
      new scope.Segment(curves[0].point1, undefined, curves[0].handle1),
      ...curves.map((c, k) => new scope.Segment(c.point2, c.handle2, k < curves.length - 1 ? curves[k + 1].handle1 : undefined)),
    ]);
    line.transform(bend.path.globalMatrix);
    line.strokeColor = inkKey(0.3);
    line.strokeWidth = 7;
    line.strokeCap = "round";
    line.strokeScaling = false;
    line.data = { isHelper: true };
    putOnTop(line);
    bendHighlight = line;
  };

  const setBendCursor = (cursor: "grab" | "grabbing" | null) => {
    if (!cursor) {
      if (ctx.wrapper.dataset.cursor === "bend") ctx.cursor.restoreCursor();
      return;
    }
    ctx.wrapper.dataset.cursor = "bend";
    ctx.wrapper.style.cursor = cursor;
    if (ctx.deps.canvas) ctx.deps.canvas.style.cursor = cursor;
  };

  /** Hovering: highlights the line the pointer would bend, with a grab cursor. */
  const update = (pt: paper.Point, e: PointerEvent, spacePressed: boolean) => {
    const s = Engine.settings;
    let bend: Bend | null = null;
    const canBend = !spacePressed && (s.activeTool === "node" || (s.activeTool === "trace" && !Engine.activeTracePath));
    const boxOrLasso = s.activeTool === "node" && (s.nodeSelectTool === "lasso" || s.nodeSelectTool === "rect");
    const onHandle = canBend && !!Engine.pathHandlesGroup?.hitTest(pt, {
      fill: true,
      stroke: true,
      tolerance: 14 / s.zoom,
      match: (h: paper.HitResult) => !!h.item?.data?.isHandle,
    });
    if (canBend && !onHandle && !(boxOrLasso && !Engine.selectedPathForHandles)) {
      bend = bendableCurveAt(pt, lineTolerance(e));
      // With the lasso or rectangle, only the line already picked can be bent: elsewhere a drag selects.
      if (bend && boxOrLasso && bend.path !== Engine.selectedPathForHandles) bend = null;
    }
    if (bend?.curve === hoverBend?.curve && bend?.path === hoverBend?.path) return;
    hoverBend = bend;
    showBendHighlight(bend);
    setBendCursor(bend ? "grab" : null);
    ctx.deps.renderDrawings();
  };

  const clear = () => {
    hoverBend = null;
    showBendHighlight(null);
    setBendCursor(null);
  };

  return { update, clear };
}

export type BendHover = ReturnType<typeof createBendHover>;
