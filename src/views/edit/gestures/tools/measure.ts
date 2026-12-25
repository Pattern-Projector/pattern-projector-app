/** Measure: a drag measures straight across, a tap on a line measures along it, and an end of a measurement can be dragged (along its line, for one along a line). With several kept, a tap on one picks it. */
import * as Engine from "@/views/edit/engine";
import type { Drag, ToolContext } from "../drag";
import { lineTolerance } from "../hit-test";

/**
 * Drawing a measurement from `start`. It's only kept if it's long enough to be meant: a tap
 * measures the line it's on instead, along it.
 */
function newDrag(ctx: ToolContext, start: paper.Point, tolerance: number): Drag {
  const clear = () => {
    Engine.clearLiveGuidelinePreview();
    ctx.deps.renderDrawings();
  };
  return {
    cancelsOnKey: true,
    move: (e, pt) => {
      Engine.renderLiveGuidelinePreview(start, pt);
      ctx.magnifier.updateMagnifier(e);
      ctx.deps.renderDrawings();
    },
    end: (e, pt) => {
      if (pt.getDistance(start) <= 12 / Engine.settings.zoom) {
        clear();
        if (Engine.pickMeasurementAt(start, tolerance) || Engine.measureLineAt(start, tolerance, Engine.activeFabric().unit || "in")) ctx.redraw();
        return;
      }
      Engine.addGuideline(start, pt, Engine.activeFabric().unit || "in");
      Engine.setSelectedMeasureEnd(1);
      ctx.showNudge(e);
      Engine.clearLiveGuidelinePreview();
      ctx.magnifier.hideMagnifier();
      ctx.redraw();
    },
    cancel: clear,
  };
}

function endDrag(ctx: ToolContext, end: 0 | 1, tolerance: number): Drag {
  /** Its step's in the history. */
  let recorded = false;
  const save = () => {
    Engine.releaseMeasureAlong();
    if (recorded) Engine.saveSettings();
  };
  // Along a line: the line's found once, for the whole drag.
  if (Engine.activeMeasurement()?.along) Engine.holdMeasureEndAlong(end);
  return {
    move: (e, pt) => {
      if (!recorded) Engine.pushHistory();
      recorded = true;
      Engine.moveMeasureEnd(end, pt, tolerance);
      ctx.magnifier.updateMagnifier(e);
      ctx.deps.renderDrawings();
    },
    end: (e) => {
      save();
      ctx.magnifier.hideMagnifier();
      ctx.showNudge(e);
      ctx.redraw();
    },
    cancel: save,
  };
}

export function pressMeasure(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Drag {
  // An end of a measurement: picked, and moved if dragged.
  const tolerance = lineTolerance(e);
  const end = Engine.pickMeasureEndAt(pt, tolerance);
  Engine.setSelectedMeasureEnd(end);
  if (end !== null) {
    ctx.magnifier.updateMagnifier(e);
    return endDrag(ctx, end, tolerance);
  }
  Engine.renderLiveGuidelinePreview(pt, pt);
  ctx.magnifier.updateMagnifier(e);
  ctx.redraw();
  return newDrag(ctx, pt, tolerance);
}
