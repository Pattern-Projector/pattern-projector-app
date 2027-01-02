/** A template's Move, Turn and Flip buttons, for any alteration that has a template (alter/template-buttons.ts). */
import { reach } from "@/views/edit/gestures/hit-test";
import type { Drag, Press, ToolContext } from "@/views/edit/gestures/drag";
import type { AlterationDef, TemplateOps as Template } from "@/views/edit/alter/registry";

/**
 * A template's Move or Turn button. However it's let go of, the alteration is worked out again
 * where the template is now, if it was moved.
 */
function buttonDrag(ctx: ToolContext, ops: Template, follow: Drag["move"], changed: () => boolean): Drag {
  const letGo = () => {
    ctx.cursor.restoreCursor();
    if (!changed()) return;
    ops.settle();
    ctx.redraw();
  };
  return { move: follow, end: letGo, cancel: letGo };
}

function moveDrag(ctx: ToolContext, ops: Template, pressed: paper.Point): Drag {
  let last = pressed;
  let moved = false;
  return buttonDrag(
    ctx,
    ops,
    (_e, pt) => {
      const delta = pt.subtract(last);
      if (delta.length <= 1e-6) return;
      last = pt.clone();
      moved = true;
      ops.move(delta);
      ctx.deps.renderDrawings();
    },
    () => moved,
  );
}

/** Turns the template about `centre`, from where the pointer was pressed (`startAngle` round it). */
function turnDrag(ctx: ToolContext, ops: Template, centre: paper.Point, startAngle: number): Drag {
  let lastAngle = startAngle;
  /** How far it's been dragged round, and how far the template's turned (snapped). */
  let raw = 0;
  let applied = 0;
  return buttonDrag(
    ctx,
    ops,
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
        ops.turn(target - applied, centre);
        applied = target;
        ctx.deps.renderDrawings();
      }
    },
    () => applied !== 0,
  );
}

/** A template's Flip buttons: it flips when let go, unless dragged. */
function flipDrag(ctx: ToolContext, ops: Template, upAndDown: boolean): Drag {
  return {
    move: () => {},
    end: (_e, _pt, wasTap) => {
      if (!wasTap) return;
      ops.flip(upAndDown);
      ops.settle();
      ctx.redraw();
    },
    cancel: () => {},
  };
}

/** A press on one of the buttons of a template (or the second one): its drag. Undefined if it wasn't on one. */
export function templatePress(ctx: ToolContext, e: PointerEvent, pt: paper.Point, templates: Pick<AlterationDef, "template" | "secondTemplate">, buttons: paper.Group | null): Press | undefined {
  const hit = buttons?.hitTest(pt, {
    fill: true,
    tolerance: reach(e, 8, 4),
    match: (h: paper.HitResult) => !!(h.item?.data?.isTemplateMove || h.item?.data?.isTemplateTurn || h.item?.data?.isTemplateFlip),
  })?.item?.data;
  const ops = hit?.isSecondTemplate ? templates.secondTemplate : templates.template;
  if (!hit || !ops) return undefined;
  if (hit.isTemplateMove) {
    ctx.cursor.applyHandleCursor("move");
    return moveDrag(ctx, ops, pt.clone());
  }
  const area = hit.isTemplateTurn ? ops.area() : null;
  if (area) {
    const centre = area.bounds.center.clone();
    ctx.cursor.applyRotateCursor();
    return turnDrag(ctx, ops, centre, pt.subtract(centre).angle);
  }
  if (hit.isTemplateFlip) return flipDrag(ctx, ops, !!hit.flipUpAndDown);
  return undefined;
}
