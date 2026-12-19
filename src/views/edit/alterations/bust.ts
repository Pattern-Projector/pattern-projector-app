/**
 * The bust adjustment: its style, length, full or small, how much, and the seam allowance in the
 * toolbar; and on the canvas, the template's marks to place and its Move, Turn and Flip buttons.
 */
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import { renderSegmentedControl } from "@/components/segmented-control";
import type { EditActions } from "@/views/edit/toolbar";
import type { Drag, Press, ToolContext } from "@/views/edit/gestures/drag";
import { panDrag } from "@/views/edit/gestures/tools/pan";
import type { AlterationUi } from "./index";
import { alterAmount, alterDirection, amountUnit, seamAllowanceStepper } from "./controls";

/** A princess seam's centre front, chosen from the pieces to alter with the side front. */
function centreFrontControls(redraw: () => void): HTMLElement[] {
  const alter = AlterEngine.alterState;
  const mine = [alter.originalLayerName, alter.alteredLayerName, alter.cfAlteredLayerName];
  const pieces = Engine.getLayoutPieces().filter((l) => !l.data?.alterationRecord && !mine.includes(l.name));
  const choice = renderDropdown(
    [{ value: "", label: t("Bust.chooseCentreFront") }, ...pieces.map((l) => ({ value: l.name, label: l.name }))],
    alter.cfOriginalLayerName ?? "",
    (name: string) => {
      const layer = Engine.paperScope?.project.layers.find((l) => l.name === name);
      if (layer) {
        AlterEngine.choosePrincessCentreFront(layer);
        AlterEngine.applyBustAdjust();
      }
      redraw();
    },
  );
  choice.classList.add("edit-centre-front-choice");
  choice.setAttribute("title", t("Bust.chooseCentreFront"));
  return [choice];
}

/**
 * A princess seam's small bust: how much shorter each stitched panel seam is made, by overlapping
 * (worked out from the panel seams' lengths, shown on them).
 */
function princessOverlap(onChange: () => void): HTMLElement {
  const alter = AlterEngine.alterState;
  const unit = alter.spreadUnit === "cm" ? "cm" : "in";
  const perUnit = unit === "cm" ? 96 / 2.54 : 96;
  const stepper = renderStepper(alter.princessOverlapPx / perUnit, 0, 50, (val) => {
    alter.princessOverlapPx = val * perUnit;
    onChange();
  }, unit === "cm" ? 0.1 : 0.0625, false, (v) => AlterEngine.formatFractionOrDecimal(v, unit, 16), {
    prefix: t("Bust.shorten"),
  });
  stepper.title = t("Bust.shortenTitle");
  stepper.querySelector("input")?.setAttribute("aria-label", t("Bust.shortenTitle"));
  stepper.classList.add("edit-princess-overlap");
  return stepper;
}

function controls(actions: EditActions): HTMLElement[] {
  const alter = AlterEngine.alterState;
  const content: HTMLElement[] = [];
  const princess = AlterEngine.isPrincess(alter.bustPatternType);
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const applyBust = () => {
    AlterEngine.applyBustAdjust();
    actions.refreshCanvas();
  };

  // Its cuts hinge inside the seam allowance.
  const sa = seamAllowanceStepper(t("Edit.bustSeamAllowance"), actions);

  const variant = AlterEngine.getBustVariant(alter.bustPatternType);
  const style = renderDropdown(
    Object.values(AlterEngine.BUST_VARIANTS).map((v) => ({ label: t(`Bust.variants.${v.id}`), value: v.id })),
    variant.id,
    (id: string) => {
      AlterEngine.setBustPatternType(id as typeof alter.bustPatternType);
      redraw();
    },
  );
  style.classList.add("edit-bust-style");
  style.setAttribute("title", t("Edit.bustStyle"));


  content.push(
    style,
    ...(princess
      ? centreFrontControls(redraw)
      : [
          renderSegmentedControl<"waist" | "below">({
            options: [
              { value: "waist", text: t("Bust.endsAtWaistShort"), label: t("Bust.endsAtWaist") },
              { value: "below", text: t("Bust.belowWaistShort"), label: t("Bust.belowWaist") },
            ],
            value: alter.bustEndsAtWaist ? "waist" : "below",
            onChange: (v) => {
              AlterEngine.setBustEndsAtWaist(v === "waist");
              redraw();
            },
            ariaLabel: t("Bust.pieceLength"),
            className: "edit-bust-ends-at-waist",
          }),
        ]),
    alterDirection(
      { text: t("Edit.fbaShort"), label: t("Edit.fba") },
      { text: t("Edit.sbaShort"), label: t("Edit.sba") },
      () => {
        applyBust();
        actions.refresh();
      },
    ),
    // A princess seam's small bust has two boxes in the one unit, which follows them.
    ...(princess && alter.spreadDirection === "remove"
      ? [alterAmount(applyBust, redraw, undefined, true), princessOverlap(applyBust), amountUnit(applyBust, redraw)]
      : [alterAmount(applyBust, redraw)]),
    sa,
  );
  return content;
}

function press(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Press {
  const s = Engine.settings;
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
      AlterEngine.settleBustMarks();
      ctx.redraw();
    },
    cancel: () => ctx.deps.renderDrawings(),
  };
}

export const bustAdjustmentUi: AlterationUi = {
  label: () => t("Edit.bustAdjustment"),
  menu: () => [{ group: "fit", icon: "bust", label: t("Edit.bustAdjustment"), className: "edit-start-bust" }],
  controls,
  press,
};
