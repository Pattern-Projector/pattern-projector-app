/**
 * Alter: dragging the ends of a slash, shaping a seam being added, and the bust template's
 * buttons and marks.
 */
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import type { Drag, Press, ToolContext } from "../drag";
import { panDrag } from "./pan";
import { handleTolerance, reach } from "../hit-test";

export function pressAlter(ctx: ToolContext, e: PointerEvent, pt: paper.Point, isSecondTap: () => boolean): Press {
  const s = Engine.settings;
  if (AlterEngine.alterState.mode === "slash_spread") {
    const hitHandle = AlterEngine.alterState.helperGroup?.hitTest(pt, {
      segments: true,
      fill: true,
      stroke: true,
      tolerance: 15 / s.zoom,
      match: (hit: paper.HitResult) => hit.item?.data?.isSlashHandle !== undefined,
    });

    if (hitHandle?.item?.data?.isSlashHandle) {
      return slashDrag(ctx, hitHandle.item.data.isSlashHandle);
    }

    // Also check proximity to p1 or p2 directly
    if (AlterEngine.alterState.slashStart && pt.getDistance(AlterEngine.alterState.slashStart) < 20 / s.zoom) {
      return slashDrag(ctx, "start");
    }
    if (AlterEngine.alterState.slashEnd && pt.getDistance(AlterEngine.alterState.slashEnd) < 20 / s.zoom) {
      return slashDrag(ctx, "end");
    }

    // Picking the grainline: selecting a line on the piece picks it.
    return panDrag(ctx, e, AlterEngine.alterState.pickingGrain ? (tap) => {
      if (!AlterEngine.pickGrainAt(tap, 10 / s.zoom)) return;
      ctx.deps.renderDrawings();
      ctx.deps.refreshUI?.();
    } : undefined);
  } else if (AlterEngine.alterState.mode === "add_seam") {
    const hit = AlterEngine.seamHitAt(pt, handleTolerance(e));
    if (hit?.kind === "point") {
      ctx.magnifier.updateMagnifier(e);
      return seamPointDrag(ctx, hit.index, isSecondTap());
    }
    if (hit?.kind === "line") {
      return seamLineDrag(ctx, hit.curve, pt.clone());
    }
    return panDrag(ctx, e);
  } else if (AlterEngine.alterState.mode === "bust_adjustment") {
    const isAdjusted = Math.abs(AlterEngine.alterState.spreadAmount) > 1e-4;
    const princess = AlterEngine.isPrincess(AlterEngine.alterState.bustPatternType);
    if (isAdjusted) {
      const hitHandle = AlterEngine.alterState.helperGroup?.hitTest(pt, {
        segments: true,
        fill: true,
        stroke: true,
        tolerance: 15 / s.zoom,
        match: (hit: paper.HitResult) => {
          const hName = hit.item?.data?.isBustHandle;
          // A princess seam's marks can still be moved once it's adjusted.
          if (princess) return typeof hName === "string" && AlterEngine.isPrincessMark(hName);
          return hName === "sideSeamControl" || hName === "sideSeamControlUpper" || hName === "sideSeamControlLower";
        },
      });
      if (hitHandle?.item?.data?.isBustHandle) {
        return bustMarkDrag(ctx, hitHandle.item.data.isBustHandle);
      }
      if (princess) {
        return panDrag(ctx, e);
      }
      const t = AlterEngine.alterState.bustTemplate;
      const armPt = t ? (t.armscyeSide || t.armholePoint1) : null;
      const ctrlPt = t?.sideSeamControl || (t && armPt && t.waistSide ? armPt.add(t.waistSide).multiply(0.5) : null);
      // A side seam that turns as one piece has no curve to bend.
      const rigidSide = AlterEngine.getBustVariant(AlterEngine.alterState.bustPatternType).rigidSide;
      if (ctrlPt && !rigidSide && pt.getDistance(ctrlPt) < 20 / s.zoom) {
        return bustMarkDrag(ctx, "sideSeamControl");
      }
      if (t?.sideSeamControlUpper && pt.getDistance(t.sideSeamControlUpper) < 20 / s.zoom) {
        return bustMarkDrag(ctx, "sideSeamControlUpper");
      }
      if (t?.sideSeamControlLower && pt.getDistance(t.sideSeamControlLower) < 20 / s.zoom) {
        return bustMarkDrag(ctx, "sideSeamControlLower");
      }
      return panDrag(ctx, e);
    }

    // Move, Turn and Flip, above the template.
    const hitButton = AlterEngine.alterState.helperGroup?.hitTest(pt, {
      fill: true,
      tolerance: reach(e, 8, 4),
      match: (hit: paper.HitResult) => !!(hit.item?.data?.isBustMove || hit.item?.data?.isBustTurn || hit.item?.data?.isBustFlip),
    });
    if (hitButton?.item?.data?.isBustMove) {
      ctx.cursor.applyHandleCursor("move");
      return bustMoveDrag(ctx, pt.clone());
    }
    const area = hitButton?.item?.data?.isBustTurn ? AlterEngine.bustTemplateArea() : null;
    if (area) {
      const centre = area.bounds.center.clone();
      ctx.cursor.applyRotateCursor();
      return bustTurnDrag(ctx, centre, pt.subtract(centre).angle);
    }
    if (hitButton?.item?.data?.isBustFlip) {
      return bustFlipDrag(ctx, !!hitButton.item.data.flipUpAndDown);
    }

    const hitHandle = AlterEngine.alterState.helperGroup?.hitTest(pt, {
      segments: true,
      fill: true,
      stroke: true,
      tolerance: 15 / s.zoom,
      match: (hit: paper.HitResult) => {
        const hName = hit.item?.data?.isBustHandle;
        return hName !== undefined && !hName.startsWith("sideSeamControl");
      },
    });
    if (hitHandle?.item?.data?.isBustHandle) {
      return bustMarkDrag(ctx, hitHandle.item.data.isBustHandle);
    }
    const t = AlterEngine.alterState.bustTemplate;
    // A princess seam's marks are only those drawn.
    if (t && !princess) {
      const handles: Array<[string, paper.Point | null | undefined]> = [
        ["apex", t.apex],
        ["cfNeck", t.cfNeck],
        ["waistSlashStart", t.waistSlashStart],
        ["waistSlashEnd", t.waistSlashEnd],
        ["waistCenter", t.waistCenter],
        ["waistSide", t.waistSide],
        ["shoulderPoint", t.shoulderPoint],
        ["neckPoint", t.neckPoint],
        ["armholePoint4", t.armholePoint4],
        ["armholePoint5", t.armholePoint5],
        ["armscyeSide", t.armscyeSide || t.armholePoint1],
      ];
      for (const [name, handlePt] of handles) {
        if (handlePt && pt.getDistance(handlePt) < 20 / s.zoom) {
          return bustMarkDrag(ctx, name);
        }
      }
    }
    return panDrag(ctx, e);
  }
  return null;
}

/**
 * One end of the slash, while spreading. Each move redoes the whole cut, so it's done once a frame
 * for where the pointer has got to, not for every move event between frames.
 */
function slashDrag(ctx: ToolContext, end: "start" | "end"): Drag {
  let latest: { e: PointerEvent; pt: paper.Point } | null = null;
  let frame = 0;
  const apply = () => {
    frame = 0;
    if (!latest) return;
    const { e, pt } = latest;
    latest = null;
    const { slashStart, slashEnd } = AlterEngine.alterState;
    // With Along grain on, an end near square or level to the grainline settles there.
    const to = (fixed: paper.Point) => AlterEngine.snapToGrain(fixed, pt);
    if (end === "start" && slashEnd) AlterEngine.performSlash(to(slashEnd), slashEnd);
    else if (end === "end" && slashStart) AlterEngine.performSlash(slashStart, to(slashStart));
    ctx.deps.renderDrawings();
    ctx.magnifier.updateMagnifier(e);
    ctx.deps.refreshUI?.();
  };
  const drop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    latest = null;
  };
  return {
    move: (e, pt) => {
      latest = { e, pt };
      if (!frame) frame = requestAnimationFrame(apply);
    },
    end: () => {
      if (frame) cancelAnimationFrame(frame);
      apply();
      ctx.magnifier.hideMagnifier();
      ctx.redraw();
    },
    cancel: () => {
      drop();
      ctx.deps.renderDrawings();
    },
  };
}

/** A drag on the seam being added: `follow` as it moves, `tapped` if it's let go where it was. */
function seamDrag(ctx: ToolContext, follow: (pt: paper.Point) => void, tapped: () => void): Drag {
  return {
    move: (e, pt) => {
      follow(pt);
      ctx.deps.renderDrawings();
      ctx.magnifier.updateMagnifier(e);
      ctx.deps.refreshUI?.();
    },
    end: (_e, _pt, wasTap) => {
      if (wasTap) tapped();
      ctx.magnifier.hideMagnifier();
      ctx.redraw();
    },
    cancel: () => {},
  };
}

/** A point of the seam: dragged, it moves. Tapped, it's picked or let go; a double tap deletes it. */
function seamPointDrag(ctx: ToolContext, index: number, doubleTap: boolean): Drag {
  return seamDrag(
    ctx,
    (pt) => AlterEngine.moveSeamPoint(index, pt),
    () => {
      const picked = AlterEngine.alterState.selectedSeamPoint === index;
      AlterEngine.selectSeamPoint(doubleTap || !picked ? index : null);
      if (doubleTap) AlterEngine.removeSeamPoint();
    },
  );
}

/** The seam's line between two points: dragged, it bends. Tapped, it gets a point there. */
function seamLineDrag(ctx: ToolContext, curve: number, pressed: paper.Point): Drag {
  return seamDrag(
    ctx,
    (pt) => AlterEngine.bendSeamThrough(curve, pt),
    () => AlterEngine.addSeamPoint(pressed),
  );
}

/** One of the bust template's marks. */
function bustMarkDrag(ctx: ToolContext, handle: string): Drag {
  return {
    isBustMark: true,
    move: (e, pt) => {
      AlterEngine.updateBustHandle(handle, pt);
      ctx.deps.renderDrawings();
      ctx.magnifier.updateMagnifier(e);
    },
    end: () => {
      ctx.magnifier.hideMagnifier();
      ctx.redraw();
    },
    cancel: () => ctx.deps.renderDrawings(),
  };
}

/**
 * The bust template's Move or Turn button. However it's let go of, the piece is cut again where
 * the template is now, if it was changed.
 */
function bustButtonDrag(ctx: ToolContext, follow: Drag["move"], changed: () => boolean): Drag {
  const letGo = () => {
    ctx.cursor.restoreCursor();
    if (!changed()) return;
    AlterEngine.refreshBustWorkflow();
    ctx.redraw();
  };
  return { move: follow, end: letGo, cancel: letGo };
}

function bustMoveDrag(ctx: ToolContext, pressed: paper.Point): Drag {
  let last = pressed;
  let moved = false;
  return bustButtonDrag(
    ctx,
    (_e, pt) => {
      const delta = pt.subtract(last);
      if (delta.length <= 1e-6) return;
      last = pt.clone();
      moved = true;
      AlterEngine.translateBustTemplate(delta, false);
      ctx.deps.renderDrawings();
    },
    () => moved,
  );
}

/** Turns the template about `centre`, from where the pointer was pressed (`startAngle` round it). */
function bustTurnDrag(ctx: ToolContext, centre: paper.Point, startAngle: number): Drag {
  let lastAngle = startAngle;
  /** How far it's been dragged round, and how far the template's turned (snapped). */
  let raw = 0;
  let applied = 0;
  return bustButtonDrag(
    ctx,
    (e, pt) => {
      const angle = pt.subtract(centre).angle;
      let delta = angle - lastAngle;
      while (delta > 180) delta -= 360;
      while (delta < -180) delta += 360;
      lastAngle = angle;
      raw += delta;
      // Shift turns in 15° steps; otherwise it settles on a quarter or eighth turn when near one.
      const near45 = Math.round(raw / 45) * 45;
      const target = e.shiftKey ? Math.round(raw / 15) * 15 : Math.abs(raw - near45) <= 5 ? near45 : raw;
      if (Math.abs(target - applied) >= 0.05) {
        AlterEngine.rotateBustTemplate(target - applied, centre, false);
        applied = target;
        ctx.deps.renderDrawings();
      }
    },
    () => applied !== 0,
  );
}

/** The bust template's Flip buttons: it flips when let go, unless dragged. */
function bustFlipDrag(ctx: ToolContext, upAndDown: boolean): Drag {
  return {
    move: () => {},
    end: (_e, _pt, wasTap) => {
      if (!wasTap) return;
      AlterEngine.flipBustTemplate(upAndDown);
      ctx.redraw();
    },
    cancel: () => {},
  };
}
