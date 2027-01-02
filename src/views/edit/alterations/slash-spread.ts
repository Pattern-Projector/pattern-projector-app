/** Slash and spread, and Lengthen or shorten: how much and which way, pivot or even, the grainline, and its cut's ends on the canvas. */
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import type { SlashSettings } from "@/views/edit/alter/types";
import { renderSegmentedControl } from "@/components/segmented-control";
import { renderStepper } from "@/components/stepper";
import { renderDropdown } from "@/components/dropdown";
import { grainDirectionText, renderLineChip } from "@/views/edit/line-chip";
import { setAlterGrainHovered } from "@/views/edit/cutting";
import { textButton } from "@/views/edit/toolbar-buttons";
import type { EditActions } from "@/views/edit/toolbar";
import type { Drag, ToolContext } from "@/views/edit/gestures/drag";
import { panDrag } from "@/views/edit/gestures/tools/pan";
import { frameDrag } from "@/views/edit/gestures/tools/frame-drag";
import type { AlterationUi } from "./index";
import { alterAmount, alterDirection, amountUnit, hingeAllowance } from "./controls";

function controls(actions: EditActions): HTMLElement[] {
  const alter = AlterEngine.alterState;
  const content: HTMLElement[] = [];
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const applySlash = () => {
    AlterEngine.applySpread();
    actions.refreshCanvas();
  };
  const pivots = alter.spreadType !== "parallel";
  // A pivot on the edge (a relief cut's, too) hinges inside the seam allowance. An L's corner has none,
  // and a parallel spread moves the whole side.
  const hinges = pivots && (!AlterEngine.pivotsAtCorner() || AlterEngine.hasRelief());
  // With more than the amount to measure, the one unit follows the boxes.
  const sharedUnit = hinges || !!alter.slashSeveral;
  // A lengthen or shorten is always one cut straight across.
  if (!alter.lengthen) content.push(cutChoice(redraw));
  content.push(
    alterAmount(applySlash, redraw, undefined, sharedUnit),
    alterDirection(
      { text: t("Edit.spread"), label: t("Edit.spread") },
      { text: t("Common.overlap"), label: t("Common.overlap") },
      () => {
        applySlash();
        actions.refresh();
      },
    ),
  );
  // A lengthen or shorten is always spread evenly: only a slash and spread can pivot.
  if (!alter.lengthen) {
    content.push(renderSegmentedControl<"pivot" | "parallel">({
      options: [
        { value: "pivot", text: t("Edit.pivotShort"), label: t("Edit.pivot") },
        { value: "parallel", text: t("Edit.parallelShort"), label: t("Edit.parallel") },
      ],
      value: alter.spreadType === "parallel" ? "parallel" : "pivot",
      onChange: (v) => {
        alter.spreadType = v;
        // A pivot doesn't go by the grainline: no line is picked for it.
        if (v === "pivot") alter.pickingGrain = false;
        applySlash();
        actions.refresh();
        actions.refreshCanvas();
      },
      ariaLabel: t("Edit.spreadType"),
      className: "edit-alter-spread-type",
    }));
    if (pivots && AlterEngine.cutShape() === "l") {
      content.push(pivotPlace(() => {
        applySlash();
        actions.refresh();
      }));
    }
  }
  // The grainline and Along grain, for an even spread: a pivot turns about its hinge whichever way the grain runs.
  if (alter.spreadType === "parallel") {
    // The piece's grainline, or one picked on the piece if it has none yet.
    const known = alter.grainAngle !== null;
    // As in a piece's panel: select it to pick another line, then select the line on the piece.
    const grainChip = renderLineChip({
      kind: "grain",
      label: t("Core.grainline"),
      status: alter.pickingGrain
        ? t("Edit.tapGrainline")
        : alter.grainAngle !== null
          ? grainDirectionText({ a: { x: 0, y: 0 }, b: { x: Math.cos((alter.grainAngle * Math.PI) / 180), y: Math.sin((alter.grainAngle * Math.PI) / 180) } })
          : t("Edit.lineNotSet"),
      missing: !known && !alter.pickingGrain,
      picking: alter.pickingGrain,
      title: t("Edit.pickGrainTitle"),
      onToggle: () => {
        alter.pickingGrain = !alter.pickingGrain;
        actions.refresh();
        actions.refreshCanvas();
      },
      onHover: (on) => {
        setAlterGrainHovered(on);
        actions.refreshCanvas();
      },
    });
    grainChip.classList.add("edit-alter-grain");
    content.push(grainChip);
    // Whether the spread goes along that line, and the cut snaps square or level to it.
    // With no grainline yet, it starts picking one: once picked, the spread goes along it.
    content.push(textButton({
      text: t("Edit.alongGrain"),
      title: t("Edit.alongGrainTitle"),
      active: known && alter.alongGrain,
      className: "edit-alter-along-grain",
      onclick: () => {
        if (known) {
          alter.alongGrain = !alter.alongGrain;
          applySlash();
        } else {
          alter.pickingGrain = !alter.pickingGrain;
        }
        actions.refresh();
        actions.refreshCanvas();
      },
    }));
  }
  if (hinges) content.push(hingeAllowance(actions));
  content.push(...severalSteppers(actions));
  if (sharedUnit) content.push(amountUnit(applySlash, redraw, hinges));
  if (!alter.lengthen && pivots) content.push(reliefButton(redraw));
  return content;
}

/** With several cuts: how many, and how far apart (in the amount's unit). */
function severalSteppers(actions: EditActions): HTMLElement[] {
  const alter = AlterEngine.alterState;
  const several = alter.slashSeveral;
  if (!several) return [];
  const cm = alter.spreadUnit === "cm";
  const perUnit = cm ? 96 / 2.54 : 96;
  const apply = () => {
    AlterEngine.applySpread();
    actions.refreshCanvas();
  };
  const cuts = renderStepper(several.cuts, 2, 12, (val) => {
    several.cuts = Math.round(val);
    apply();
  }, 1, false, (v) => String(Math.round(v)), { unit: "", prefix: t("Edit.cuts"), title: t("Edit.cutsTitle") });
  const apart = renderStepper(several.apart / perUnit, cm ? 0.5 : 0.25, 50, (val) => {
    several.apart = val * perUnit;
    apply();
  }, cm ? 0.5 : 0.25, false, (v) => AlterEngine.formatFractionOrDecimal(v, alter.spreadUnit), {
    prefix: t("Edit.cutsApart"),
  });
  cuts.querySelector("input")?.setAttribute("aria-label", t("Edit.cutsTitle"));
  apart.querySelector("input")?.setAttribute("aria-label", t("Edit.cutsApartTitle"));
  apart.title = t("Edit.cutsApartTitle");
  return [cuts, apart];
}

/** The type of cut: straight, an L, or several. */
function cutChoice(redraw: () => void): HTMLElement {
  const chosen = AlterEngine.alterState.slashSeveral ? "several" : AlterEngine.cutShape();
  const choice = renderDropdown(
    [
      { value: "straight", label: t("Edit.cutStraight"), title: t("Edit.cutStraightLabel") },
      { value: "l", label: t("Edit.cutL"), title: t("Edit.cutLLabel") },
      { value: "several", label: t("Edit.severalCuts"), title: t("Edit.severalCutsTitle") },
    ],
    chosen,
    (value) => {
      if (value === chosen) return;
      if (value === "several") AlterEngine.setSeveralCuts(true);
      else {
        if (chosen === "several") AlterEngine.setSeveralCuts(false);
        AlterEngine.setCutShape(value as AlterEngine.CutShape);
      }
      redraw();
    },
  );
  choice.classList.add("edit-alter-cut");
  choice.setAttribute("title", t("Edit.cutType"));
  return choice;
}

/** Where an L pivots: where it starts on the edge, or at its corner. */
function pivotPlace(onChange: () => void): HTMLElement {
  return renderSegmentedControl<"edge" | "corner">({
    options: [
      { value: "edge", text: t("Edit.pivotAtEdge"), label: t("Edit.pivotAtEdgeLabel") },
      { value: "corner", text: t("Edit.pivotAtCorner"), label: t("Edit.pivotAtCornerLabel") },
    ],
    value: AlterEngine.pivotsAtCorner() ? "corner" : "edge",
    onChange: (v) => {
      AlterEngine.alterState.slashPivotAtCorner = v === "corner";
      onChange();
    },
    ariaLabel: t("Edit.pivotPlace"),
    className: "edit-alter-pivot-place",
  });
}

/** The relief cut, on or off. Only for a cut that turns: it keeps a seam in line across it. */
function reliefButton(redraw: () => void): HTMLElement {
  return textButton({
    text: t("Edit.reliefCut"),
    title: t("Edit.reliefCutTitle"),
    active: AlterEngine.hasRelief(),
    className: "edit-alter-relief",
    onclick: () => {
      AlterEngine.setRelief(!AlterEngine.hasRelief());
      redraw();
    },
  });
}

type SlashHandle = "start" | "corner" | "end" | "reliefStart" | "reliefEnd";

/** An end of the slash, or where it bends, while spreading. */
function slashDrag(ctx: ToolContext, handle: SlashHandle, cornerIndex = 0): Drag {
  return frameDrag(ctx, (pt) => {
    const { slashStart, slashEnd, slashCorners } = AlterEngine.alterState;
    if (!slashStart || !slashEnd) return;
    const points = AlterEngine.cutPoints();
    const corners = slashCorners.map((c) => c.clone());
    // With Along grain on, an end near square or level to the grainline settles there, by the
    // point next to it (the corner, on an L).
    const to = (fixed: paper.Point) => AlterEngine.snapToGrain(fixed, pt);
    // A relief cut's start keeps to the piece's edge, its end to the main cut.
    if (handle === "reliefStart" || handle === "reliefEnd") AlterEngine.moveReliefEnd(handle === "reliefStart" ? "start" : "end", pt);
    else if (handle === "start") AlterEngine.performSlash(to(points[1]), slashEnd, corners);
    else if (handle === "end") AlterEngine.performSlash(slashStart, to(points[points.length - 2]), corners);
    else if (corners[cornerIndex]) {
      // Near square, a corner settles square.
      corners[cornerIndex] = AlterEngine.snapCorner(points[cornerIndex], points[cornerIndex + 2], pt);
      AlterEngine.performSlash(slashStart, slashEnd, corners);
    }
  }, { moveMark: (pt) => AlterEngine.moveDrawnMark((data) => data.isSlashHandle === handle && (handle !== "corner" || data.cornerIndex === cornerIndex), pt) });
}


function press(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Drag | null {
  const zoom = Engine.settings.zoom;
  const alter = AlterEngine.alterState;
  const hitHandle = alter.helperGroup?.hitTest(pt, {
    segments: true,
    fill: true,
    stroke: true,
    tolerance: 15 / zoom,
    match: (hit: paper.HitResult) => hit.item?.data?.isSlashHandle !== undefined,
  });
  const data = hitHandle?.item?.data;
  if (data?.isSlashHandle) return slashDrag(ctx, data.isSlashHandle as SlashHandle, data.cornerIndex ?? 0);
  // Near either end, or a corner.
  if (alter.slashStart && pt.getDistance(alter.slashStart) < 20 / zoom) return slashDrag(ctx, "start");
  if (alter.slashEnd && pt.getDistance(alter.slashEnd) < 20 / zoom) return slashDrag(ctx, "end");
  const corner = alter.slashCorners.findIndex((c) => pt.getDistance(c) < 20 / zoom);
  if (corner >= 0) return slashDrag(ctx, "corner", corner);
  if (alter.reliefStart && pt.getDistance(alter.reliefStart) < 20 / zoom) return slashDrag(ctx, "reliefStart");
  if (alter.reliefEnd && pt.getDistance(alter.reliefEnd) < 20 / zoom) return slashDrag(ctx, "reliefEnd");

  // Selecting a line on the piece picks it: as the grainline, while that's being picked, or for a lengthen to go on.
  const pick = alter.pickingGrain ? AlterEngine.pickGrainAt : alter.lengthen ? AlterEngine.pickCutLineAt : null;
  return panDrag(ctx, e, pick ? (tap) => {
    if (!pick(tap, 10 / zoom)) return;
    ctx.deps.renderDrawings();
    ctx.deps.refreshUI?.();
  } : undefined);
}

function stepName(settings: unknown): string {
  const kind = AlterEngine.slashKind(settings as SlashSettings);
  return kind === "lengthen" ? t("Edit.lengthen") : kind === "shorten" ? t("Edit.shorten") : t("Edit.slashSpread");
}

export const slashSpreadUi: AlterationUi = {
  label: () => t("Edit.slashSpread"),
  menu: () => [
    { group: "cuts", icon: "slash_spread", label: t("Edit.slashSpread"), className: "edit-start-slash" },
    { group: "fit", icon: "lengthen", label: t("Edit.lengthenShorten"), className: "edit-start-lengthen", preset: "lengthen" },
  ],
  stepName,
  controls,
  press,
};
