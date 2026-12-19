/** Adding a seam: its seam allowance and deleting a point in the toolbar, and shaping its line on the canvas. */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";
import * as AlterEngine from "@/views/edit/alter-engine";
import { iconButton } from "@/views/edit/toolbar-buttons";
import type { Drag, ToolContext } from "@/views/edit/gestures/drag";
import { panDrag } from "@/views/edit/gestures/tools/pan";
import { handleTolerance } from "@/views/edit/gestures/hit-test";
import type { AlterationUi } from "./index";
import { seamAllowanceStepper } from "./controls";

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

export const addSeamUi: AlterationUi = {
  label: () => t("Edit.addSeam"),
  menu: () => [
    { group: "cuts", icon: "add_seam", label: t("Edit.addSeam"), className: "edit-start-seam" },
    { group: "cuts", icon: "dart_seam", label: t("Edit.dartsIntoSeam"), className: "edit-start-dart-seam", preset: "darts" },
  ],
  controls: (actions) => [
    // Adding a seam adds this much on each side of it.
    seamAllowanceStepper(t("Edit.addSeamAllowance"), actions),
    iconButton({
      icon: "delete",
      title: withShortcut(t("Edit.deleteSeamPoint"), "delete"),
      label: t("Common.delete"),
      className: "edit-seam-delete-point",
      disabled: !AlterEngine.canRemoveSeamPoint(),
      onclick: () => {
        AlterEngine.removeSeamPoint();
        actions.refresh();
        actions.refreshCanvas();
      },
    }),
    ...(AlterEngine.seamHasNoDarts() ? [el("span", { class: "edit-blend-problem" }, [t("Edit.noDartsForSeam")])] : []),
  ],
  press(ctx, e, pt, isSecondTap) {
    const hit = AlterEngine.seamHitAt(pt, handleTolerance(e));
    if (hit?.kind === "point") {
      ctx.magnifier.updateMagnifier(e);
      return seamPointDrag(ctx, hit.index, isSecondTap());
    }
    if (hit?.kind === "line") return seamLineDrag(ctx, hit.curve, pt.clone());
    return panDrag(ctx, e);
  },
};
