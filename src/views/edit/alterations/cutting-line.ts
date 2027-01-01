/** Setting the cutting line: a tap chooses a line that's there, or a loop of points is dragged onto the piece. Also the button that starts it from an alteration that can't find one. */
import { t } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";
import { renderSegmentedControl } from "@/components/segmented-control";
import * as AlterEngine from "@/views/edit/alter-engine";
import { iconButton, textButton } from "@/views/edit/toolbar-buttons";
import type { EditActions } from "@/views/edit/toolbar";
import type { Drag, ToolContext } from "@/views/edit/gestures/drag";
import { panDrag } from "@/views/edit/gestures/tools/pan";
import { handleTolerance, pickTolerance, snapTolerance } from "@/views/edit/gestures/hit-test";
import { cleanUpFirst } from "./clean-up-first";
import type { AlterationUi } from "./index";

/** A drag on the loop: `follow` as it moves, `tapped` if it's let go where it was. */
function loopDrag(ctx: ToolContext, follow: (pt: paper.Point, e: PointerEvent) => void, tapped: () => void): Drag {
  return {
    move: (e, pt) => {
      follow(pt, e);
      ctx.deps.renderDrawings();
      ctx.magnifier.updateMagnifier(e);
      ctx.deps.refreshUI?.();
    },
    end: (_e, _pt, wasTap) => {
      if (wasTap) tapped();
      ctx.magnifier.hideMagnifier();
      ctx.redraw();
    },
    cancel: () => ctx.redraw(),
  };
}

/** For an alteration that couldn't find the cutting line: Clean up, if it could help, and setting the line by hand. The alteration is started again after either. */
export function findCuttingLineButtons(actions: EditActions): HTMLElement[] {
  if (!AlterEngine.lacksCuttingLine()) return [];
  const cleanUp = cleanUpFirst(actions);
  return [
    ...(cleanUp ? [textButton({ icon: "cleaning_services", text: t("Edit.cleanUp"), title: t("Edit.cleanUpTitle"), className: "edit-clean-up-first", primary: true, onclick: cleanUp })] : []),
    textButton({
      icon: "cutting_line",
      text: t("CuttingLine.name"),
      className: "edit-set-cutting-line",
      primary: !cleanUp,
      onclick: () => {
        const { mode } = AlterEngine.alterState;
        const preset = mode === "dart" ? AlterEngine.dartKind() : undefined;
        AlterEngine.startAlteration("cutting_line");
        if (mode !== "none") AlterEngine.goBackAfterCuttingLine(mode, preset);
        actions.refresh();
        actions.refreshCanvas();
      },
    }),
  ];
}

export const cuttingLineUi: AlterationUi = {
  label: () => t("CuttingLine.step"),
  menu: () => [{ group: "cuts", icon: "cutting_line", label: t("CuttingLine.name"), className: "edit-start-cutting-line" }],
  controls: (actions) => {
    const way = AlterEngine.cuttingLineWay();
    return [
      renderSegmentedControl({
        options: [
          { value: "choose" as const, label: t("CuttingLine.choose") },
          { value: "draw" as const, label: t("CuttingLine.draw") },
        ],
        value: way,
        onChange: (next) => {
          AlterEngine.setCuttingLineWay(next);
          actions.refresh();
          actions.refreshCanvas();
        },
        ariaLabel: t("CuttingLine.name"),
        className: "edit-cutting-line-way",
      }),
      ...(way === "draw"
        ? [
            iconButton({
              icon: "delete",
              title: withShortcut(t("Edit.deleteSeamPoint"), "delete"),
              label: t("Common.delete"),
              className: "edit-cutting-line-delete-point",
              disabled: !AlterEngine.canRemoveLoopPoint(),
              onclick: () => {
                AlterEngine.removeLoopPoint();
                actions.refresh();
                actions.refreshCanvas();
              },
            }),
          ]
        : []),
    ];
  },
  apply: () => {
    const next = AlterEngine.takeGoBack();
    AlterEngine.commitAlteration();
    if (!next || AlterEngine.alterState.mode !== "none") return;
    AlterEngine.startAlteration(next.mode, next.preset);
  },
  press(ctx, e, pt, isSecondTap) {
    if (AlterEngine.cuttingLineWay() === "choose") {
      return panDrag(ctx, e, (at) => {
        if (AlterEngine.pickCuttingLine(at, pickTolerance(e))) ctx.redraw();
      });
    }
    const hit = AlterEngine.loopHitAt(pt, handleTolerance(e));
    if (!hit) return panDrag(ctx, e);
    const { index } = hit;
    if (hit.kind === "line") {
      const pressed = pt.clone();
      return loopDrag(ctx, (at) => AlterEngine.bendLoop(index, at), () => AlterEngine.addLoopPoint(index, pressed));
    }
    ctx.magnifier.updateMagnifier(e);
    const doubleTap = isSecondTap();
    return loopDrag(
      ctx,
      (at, ev) => AlterEngine.moveLoopPoint(index, at, snapTolerance(ev)),
      () => {
        AlterEngine.selectLoopPoint(doubleTap || AlterEngine.selectedLoopPoint() !== index ? index : null);
        if (doubleTap) AlterEngine.removeLoopPoint();
      },
    );
  },
};
