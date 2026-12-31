/** Drawing a box or a loop round things to pick them, in Select and Points. */
import * as Engine from "@/views/edit/engine";
import { inkKey, styleGuideLine } from "../../engine/ink";
import type { Drag, ToolContext } from "../drag";
import { viewToProject } from "../context";
import { panAtEdges } from "../edge-pan";
import { putOnTop } from "../on-top";

/** Screen pixels between the lasso's points. */
const LASSO_STEP_PX = 3;

/** Picks what's inside the shape that's been drawn. */
function pickInside(shape: paper.Path, additive: boolean) {
  if (Engine.settings.activeTool === "node") {
    Engine.selectNodesInPath(shape, additive);
    return;
  }
  Engine.setPiecePicked(false);
  if (!additive) {
    Engine.setPickedPath(null);
    Engine.setActiveGrainlineItem(null);
    Engine.setActiveStampItem(null);
  }
  Engine.selectItemsInPath(shape, additive);
  Engine.updateLayoutSelectionBoxes();
}

/**
 * A drag drawing `shape`, which `follow` changes as the pointer moves. Choosing isn't a change,
 * so there's nothing for the history. The pointer is captured so letting go over a toolbar still
 * finishes. At the edge of the view, the pattern pans so the shape can carry on. A click that adds to
 * what's picked (Shift or Select more) does `onAdditiveTap`, if there is one.
 */
function selectionDrag(ctx: ToolContext, e: PointerEvent, shape: paper.Path, follow: (pt: paper.Point) => void, onAdditiveTap?: (up: PointerEvent) => void): Drag {
  styleGuideLine(shape);
  shape.fillColor = inkKey(0.06);
  putOnTop(shape);
  ctx.capture(e);
  const edges = panAtEdges(ctx, e, ({ x, y }) => {
    follow(viewToProject(ctx.wrapper, x, y));
    ctx.deps.renderDrawings();
  });
  return {
    move: (at, pt) => {
      ctx.magnifier.hideMagnifier();
      follow(pt);
      edges.follow(at);
    },
    end: (up, _pt, wasTap) => {
      edges.stop();
      const additive = up.shiftKey || Engine.isSelectMore();
      if (wasTap && additive && onAdditiveTap) {
        shape.remove();
        onAdditiveTap(up);
        return;
      }
      shape.closed = true;
      pickInside(shape, additive);
      shape.remove();
      ctx.redraw();
    },
    cancel: () => {
      edges.stop();
      shape.remove();
      ctx.deps.renderDrawings();
    },
  };
}

export function lassoDrag(ctx: ToolContext, e: PointerEvent, pt: paper.Point, onAdditiveTap?: (up: PointerEvent) => void): Drag {
  const path = new Engine.paperScope!.Path();
  path.add(pt);
  return selectionDrag(ctx, e, path, (at) => {
    // A point every few pixels is enough to follow the finger, and keeps choosing what's
    // inside quick on slower devices.
    const last = path.lastSegment?.point;
    if (!last || last.getDistance(at) * Engine.settings.zoom >= LASSO_STEP_PX) path.add(at);
  }, onAdditiveTap);
}

export function boxDrag(ctx: ToolContext, e: PointerEvent, pt: paper.Point, onAdditiveTap?: (up: PointerEvent) => void): Drag {
  const path = new Engine.paperScope!.Path.Rectangle(pt, pt);
  path.data = { isBox: true };
  const corner = pt.clone();
  return selectionDrag(ctx, e, path, (at) => {
    const x1 = Math.min(corner.x, at.x);
    const y1 = Math.min(corner.y, at.y);
    const x2 = Math.max(corner.x, at.x);
    const y2 = Math.max(corner.y, at.y);
    path.segments[0].point.set(x1, y1);
    path.segments[1].point.set(x2, y1);
    path.segments[2].point.set(x2, y2);
    path.segments[3].point.set(x1, y2);
    ctx.deps.renderDrawings();
  }, onAdditiveTap);
}
