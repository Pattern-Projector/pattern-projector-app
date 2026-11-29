/**
 * Measure: a drag measures, and an end of the measurement can be dragged. The first point of a
 * measurement being drawn is kept here, as it can outlast the press that made it.
 */
import * as Engine from "@/views/edit/engine";
import type { Drag, Press, ToolContext } from "../drag";
import { lineTolerance } from "../hit-test";

export function createMeasureTool(ctx: ToolContext) {
  const { deps, magnifier } = ctx;
  let first: paper.Point | null = null;
  /** The line from the first point follows the pointer. */
  let isShowing = false;

  /** On a touch screen, arrows round a loupe move the end picked a pixel at a time. */
  const showNudge = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") deps.penNudge?.show();
  };

  /** Measures from the first point to `to`, if it's more than `least` screen pixels away. */
  const finish = (e: PointerEvent, to: paper.Point, least: number): boolean => {
    if (!first || to.getDistance(first) <= least / Engine.settings.zoom) return false;
    Engine.addGuideline(first, to, Engine.activeFabric().unit || "in");
    Engine.setSelectedMeasureEnd(1);
    showNudge(e);
    return true;
  };

  const clear = () => {
    Engine.clearLiveGuidelinePreview();
    isShowing = false;
    first = null;
  };

  /** Shows the line to `pt`, if one's being drawn: true if it did. */
  const follow = (e: PointerEvent, pt: paper.Point): boolean => {
    if (!isShowing || !first) return false;
    Engine.renderLiveGuidelinePreview(first, pt);
    magnifier.updateMagnifier(e);
    deps.renderDrawings();
    return true;
  };

  /** Lets go of a measurement being drawn: true if there was one. */
  const cancelDrawing = (): boolean => {
    if (!isShowing) return false;
    clear();
    deps.renderDrawings();
    return true;
  };

  const drawingDrag: Drag = {
    move: (e, pt) => {
      if (!follow(e, pt)) magnifier.hideMagnifier();
    },
    end: (e, pt) => {
      if (!isShowing || !finish(e, pt, 12)) return;
      clear();
      magnifier.hideMagnifier();
      ctx.redraw();
    },
    cancel: () => {
      cancelDrawing();
    },
    // The first point is kept, for the next tap to finish.
    interrupt: () => {
      isShowing = false;
    },
  };

  const endDrag = (end: 0 | 1): Drag => {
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
        magnifier.updateMagnifier(e);
        deps.renderDrawings();
      },
      end: (e) => {
        save();
        magnifier.hideMagnifier();
        showNudge(e);
        ctx.redraw();
      },
      cancel: save,
    };
  };

  const press = (e: PointerEvent, pt: paper.Point): Press => {
    // An end of the measurement: picked, and moved if dragged.
    const end = first ? null : Engine.measureEndAt(pt, lineTolerance(e));
    if (end !== null) {
      Engine.setSelectedMeasureEnd(end);
      magnifier.updateMagnifier(e);
      return endDrag(end);
    }
    Engine.setSelectedMeasureEnd(null);
    if (!first) {
      first = pt;
      isShowing = true;
      Engine.renderLiveGuidelinePreview(first, pt);
      magnifier.updateMagnifier(e);
      ctx.redraw();
      return drawingDrag;
    }
    // There's a first point already: this press finishes the measurement.
    finish(e, pt, 4);
    clear();
    magnifier.hideMagnifier();
    ctx.redraw();
    return null;
  };

  return { press, follow, cancelDrawing };
}
