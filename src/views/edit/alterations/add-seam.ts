/** Adding a seam: its seam allowance and deleting a point in the toolbar, and shaping its line on the canvas. */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";
import * as AlterEngine from "@/views/edit/alter-engine";
import { iconButton } from "@/views/edit/toolbar-buttons";
import { renderStepper } from "@/components/stepper";
import type { EditActions } from "@/views/edit/toolbar";
import type { Drag, ToolContext } from "@/views/edit/gestures/drag";
import { panDrag } from "@/views/edit/gestures/tools/pan";
import { handleTolerance, snapTolerance } from "@/views/edit/gestures/hit-test";
import type { AlterationUi } from "./index";
import { seamAllowanceStepper } from "./controls";

/** A drag on the seam being added: `follow` as it moves, `tapped` if it's let go where it was. */
function seamDrag(ctx: ToolContext, follow: (pt: paper.Point, e: PointerEvent) => void, tapped: () => void): Drag {
  return {
    move: (e, pt) => {
      follow(pt, e);
      ctx.deps.renderDrawings();
      ctx.magnifier.updateMagnifier(e);
      ctx.deps.refreshUI?.();
    },
    end: (_e, _pt, wasTap) => {
      AlterEngine.dropSeamPoint();
      if (wasTap) tapped();
      ctx.magnifier.hideMagnifier();
      ctx.redraw();
    },
    cancel: AlterEngine.dropSeamPoint,
  };
}

/** A point of the seam: dragged, it moves. Tapped, it's picked or let go; a double tap deletes it. */
function seamPointDrag(ctx: ToolContext, index: number, doubleTap: boolean): Drag {
  return seamDrag(
    ctx,
    (pt, e) => AlterEngine.moveSeamPoint(index, pt, snapTolerance(e)),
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

/** Puts the seam straight through the centre of the piece. It's shown as on while the seam's there. */
function centreButtons(actions: EditActions): HTMLElement[] {
  if (!AlterEngine.canCentreSeam()) return [];
  const centred = AlterEngine.seamCentred();
  const button = (way: "upright" | "level", icon: "centre_upright" | "centre_level", title: string) =>
    iconButton({
      icon,
      title,
      label: t("Edit.centre"),
      className: `edit-seam-centre-${way}`,
      active: centred === way,
      onclick: () => {
        AlterEngine.centreSeam(way);
        actions.refresh();
        actions.refreshCanvas();
      },
    });
  return [button("upright", "centre_upright", t("Edit.centreSeamUpright")), button("level", "centre_level", t("Edit.centreSeamLevel"))];
}

/** How far a straight seam is from an edge of the piece, to type. */
function distanceStepper(actions: EditActions): HTMLElement[] {
  const distance = AlterEngine.seamDistance();
  if (!distance) return [];
  const { edge, way, value, most } = distance;
  const near = edge === "near";
  const name = way === "upright" ? (near ? t("Edit.foldLeftEdge") : t("Edit.foldRightEdge")) : near ? t("Edit.foldTopEdge") : t("Edit.foldBottomEdge");
  const unit = AlterEngine.getSeamAllowanceUnit();
  const stepper = renderStepper(value, 0, most, (val) => {
    AlterEngine.setSeamDistance(val);
    actions.refreshCanvas();
    // Set here, not by drawing the toolbar again, so the field being typed in stays as it is.
    const apply = document.querySelector<HTMLButtonElement>(".edit-alter-apply");
    if (apply) apply.disabled = !AlterEngine.isAlterationReady();
    const centred = AlterEngine.seamCentred();
    for (const w of ["upright", "level"] as const) {
      const button = document.querySelector(`.edit-seam-centre-${w}`);
      button?.classList.toggle("active", centred === w);
      button?.setAttribute("aria-pressed", String(centred === w));
    }
  }, unit === "cm" ? 0.5 : 0.125, false, AlterEngine.formatSeamDistance, { unit, prefix: name });
  stepper.classList.add("edit-seam-distance");
  const title = t("Edit.seamDistance").replace("{edge}", name.toLocaleLowerCase());
  stepper.title = title;
  stepper.querySelector("input")?.setAttribute("aria-label", title);
  return [stepper];
}

export const addSeamUi: AlterationUi = {
  label: () => t("Edit.addSeam"),
  menu: () => [
    { group: "cuts", icon: "add_seam", label: t("Edit.addSeam"), className: "edit-start-seam" },
    { group: "cuts", icon: "dart_seam", label: t("Edit.dartsIntoSeam"), className: "edit-start-dart-seam", preset: "darts" },
  ],
  controls: (actions) => [
    ...centreButtons(actions),
    ...distanceStepper(actions),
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
      AlterEngine.readSeamPiece();
      return seamPointDrag(ctx, hit.index, isSecondTap());
    }
    if (hit?.kind === "line") return seamLineDrag(ctx, hit.curve, pt.clone());
    if (hit?.kind === "distance") {
      return panDrag(ctx, e, () => {
        AlterEngine.measureSeamFrom(hit.edge);
        ctx.redraw();
        const input = document.querySelector<HTMLInputElement>(".edit-seam-distance input");
        input?.focus();
        input?.select();
      });
    }
    return panDrag(ctx, e);
  },
};
