/** Measure: a drag measures, and an end of the measurement can be dragged. */
import * as Engine from "@/views/edit/engine";
import type { Drag, ToolContext } from "../drag";
import { lineTolerance } from "../hit-test";

/** On a touch screen, arrows round a loupe move the end picked a pixel at a time. */
function showNudge(ctx: ToolContext, e: PointerEvent) {
  if (e.pointerType !== "mouse") ctx.deps.penNudge?.show();
}

/** Drawing a measurement from `start`. It's only kept if it's long enough to be meant. */
function newDrag(ctx: ToolContext, start: paper.Point): Drag {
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
        return;
      }
      Engine.addGuideline(start, pt, Engine.activeFabric().unit || "in");
      Engine.setSelectedMeasureEnd(1);
      showNudge(ctx, e);
      Engine.clearLiveGuidelinePreview();
      ctx.magnifier.hideMagnifier();
      ctx.redraw();
    },
    cancel: clear,
  };
}

function endDrag(ctx: ToolContext, end: 0 | 1): Drag {
  /** Its step's in the history. */
  let recorded = false;
  const save = () => {
    if (recorded) Engine.saveSettings();
  };
  return {
    move: (e, pt) => {
      if (!recorded) Engine.pushHistory();
      recorded = true;
      Engine.moveMeasureEnd(end, pt);
      ctx.magnifier.updateMagnifier(e);
      ctx.deps.renderDrawings();
    },
    end: (e) => {
      save();
      ctx.magnifier.hideMagnifier();
      showNudge(ctx, e);
      ctx.redraw();
    },
    cancel: save,
  };
}

export function pressMeasure(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Drag {
  // An end of the measurement: picked, and moved if dragged.
  const end = Engine.measureEndAt(pt, lineTolerance(e));
  Engine.setSelectedMeasureEnd(end);
  if (end !== null) {
    ctx.magnifier.updateMagnifier(e);
    return endDrag(ctx, end);
  }
  Engine.renderLiveGuidelinePreview(pt, pt);
  ctx.magnifier.updateMagnifier(e);
  ctx.redraw();
  return newDrag(ctx, pt);
}
