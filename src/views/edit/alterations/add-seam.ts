/** Adding a seam: its seam allowance and deleting a point in the toolbar, and shaping its line on the canvas. */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";
import * as AlterEngine from "@/views/edit/alter-engine";
import { iconButton, textButton } from "@/views/edit/toolbar-buttons";
import { renderStepper } from "@/components/stepper";
import type { EditActions } from "@/views/edit/toolbar";
import type { Drag, ToolContext } from "@/views/edit/gestures/drag";
import { panDrag } from "@/views/edit/gestures/tools/pan";
import { handleTolerance, snapTolerance } from "@/views/edit/gestures/hit-test";
import type { AlterationUi } from "./index";
import { seamAllowanceStepper, seamAllowanceUnit } from "./controls";

/** A drag on the seam being added: `follow` as it moves, `tapped` if it's let go where it was. */
function seamDrag(ctx: ToolContext, follow: (pt: paper.Point, e: PointerEvent) => void, tapped: () => void): Drag {
  return {
    move: (e, pt) => {
      follow(pt, e);
      ctx.deps.renderDrawings();
      ctx.magnifier.updateMagnifier(e);
      ctx.deps.refreshToolbar?.();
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

/** A press on the points or line of whatever line is being shaped: a seam, or a line to cut on. Undefined if it wasn't on either. */
export function shapePress(ctx: ToolContext, e: PointerEvent, pt: paper.Point, isSecondTap: () => boolean): Drag | undefined {
  const hit = AlterEngine.seamHitAt(pt, handleTolerance(e));
  if (hit?.kind === "point") {
    ctx.magnifier.updateMagnifier(e);
    AlterEngine.readSeamPiece();
    return seamPointDrag(ctx, hit.index, isSecondTap());
  }
  return hit?.kind === "line" ? seamLineDrag(ctx, hit.curve, pt.clone()) : undefined;
}

/** Puts the seam straight through the centre of the piece. It's shown as on while the seam's there. */
function centreButtons(actions: EditActions): HTMLElement[] {
  if (!AlterEngine.canCentreSeam()) return [];
  const centred = AlterEngine.seamCentred();
  const button = (way: "upright" | "level", icon: "centre_upright" | "centre_level", label: string, title: string) =>
    iconButton({
      icon,
      title,
      label,
      className: `edit-seam-centre-${way}`,
      active: centred === way,
      onclick: () => {
        AlterEngine.centreSeam(way);
        actions.refresh();
        actions.refreshCanvas();
      },
    });
  return [button("upright", "centre_upright", t("Edit.centreV"), t("Edit.centreSeamUpright")), button("level", "centre_level", t("Edit.centreH"), t("Edit.centreSeamLevel"))];
}

/** A share of the piece as it's written: to two decimals at most. */
const formatPercent = (percent: number) => String(Number(percent.toFixed(2)));

/**
 * How far a straight seam is from an edge of the piece, to type: as a length, and as a percentage
 * of the way across. Changing either one moves the seam and updates the other.
 */
function distanceBoxes(actions: EditActions): HTMLElement[] {
  const distance = AlterEngine.seamDistance();
  if (!distance) return [];
  const { edge, way, value, most } = distance;
  const near = edge === "near";
  const name = way === "upright" ? (near ? t("Edit.foldLeftEdge") : t("Edit.foldRightEdge")) : near ? t("Edit.foldTopEdge") : t("Edit.foldBottomEdge");
  const move = (val: number) => {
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
  };
  const length = renderStepper(value, 0, most, (val) => {
    move(val);
    percent.setValue(toPercent(val));
  }, AlterEngine.getSeamAllowanceUnit() === "cm" ? 0.5 : 0.125, false, AlterEngine.formatSeamDistance, { prefix: name });
  const toPercent = (val: number) => (val / most) * 100;
  const percent = renderStepper(toPercent(value), 0, 100, (val) => {
    move((val / 100) * most);
    length.setValue((val / 100) * most);
  }, 1, false, formatPercent, { unit: "%" });
  const describe = (box: HTMLElement, className: string, title: string) => {
    box.classList.add(className);
    box.title = title.replace("{edge}", name.toLocaleLowerCase());
    box.querySelector("input")?.setAttribute("aria-label", box.title);
  };
  describe(length, "edit-seam-distance", t("Edit.seamDistance"));
  describe(percent, "edit-seam-percent", way === "upright" ? t("Edit.seamPercentWidth") : t("Edit.seamPercentHeight"));
  return [length, percent];
}

/** Marking a dart that wasn't found, for the seam to take in. While that's being done, it's all there is to do. */
function markDartButton(actions: EditActions): HTMLElement {
  const marking = AlterEngine.isMarkingSeamDart();
  return textButton({
    text: marking ? t("Common.done") : t("Edit.markDart"),
    title: marking ? t("Edit.markDartDone") : t("Edit.markDartTitle"),
    className: "edit-seam-mark-dart",
    primary: marking,
    onclick: () => {
      if (marking) AlterEngine.finishSeamDart();
      else AlterEngine.markSeamDart();
      actions.refresh();
      actions.refreshCanvas();
    },
  });
}

export const addSeamUi: AlterationUi = {
  label: () => t("Edit.addSeam"),
  menu: () => [
    { group: "cuts", icon: "add_seam", label: t("Edit.addSeam"), className: "edit-start-seam" },
    { group: "cuts", icon: "dart_seam", label: t("Edit.dartsIntoSeam"), className: "edit-start-dart-seam", preset: "darts" },
  ],
  controls: (actions) => AlterEngine.isMarkingSeamDart() ? [markDartButton(actions)] : [
    // First, so it's in sight on a narrow screen.
    ...(AlterEngine.seamTakesDarts() ? [markDartButton(actions)] : []),
    ...centreButtons(actions),
    ...distanceBoxes(actions),
    // Adding a seam adds this much on each side of it.
    seamAllowanceStepper(t("Edit.addSeamAllowance"), actions, AlterEngine.getSeamAllowanceUnit()),
    // The distance and the seam allowance are both in it.
    seamAllowanceUnit(actions),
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
    if (AlterEngine.isMarkingSeamDart()) return undefined;
    const onLine = shapePress(ctx, e, pt, isSecondTap);
    if (onLine) return onLine;
    const hit = AlterEngine.seamHitAt(pt, handleTolerance(e));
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
