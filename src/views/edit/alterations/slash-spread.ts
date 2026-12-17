/** Slash and spread, and Lengthen or shorten: how much and which way, pivot or even, the grainline, and its cut's ends on the canvas. */
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import type { SlashSettings } from "@/views/edit/alter/types";
import { renderSegmentedControl } from "@/components/segmented-control";
import { grainDirectionText, renderLineChip } from "@/views/edit/line-chip";
import { setAlterGrainHovered } from "@/views/edit/cutting";
import { textButton } from "@/views/edit/toolbar-buttons";
import type { EditActions } from "@/views/edit/toolbar";
import type { Drag, ToolContext } from "@/views/edit/gestures/drag";
import { panDrag } from "@/views/edit/gestures/tools/pan";
import { frameDrag } from "@/views/edit/gestures/tools/frame-drag";
import type { AlterationUi } from "./index";
import { alterAmount, alterDirection, seamAllowanceStepper } from "./controls";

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
  // A pivot hinges inside the seam allowance.
  const sa = seamAllowanceStepper(t("Edit.bustSeamAllowance"), actions);
  content.push(
    alterAmount(applySlash, redraw),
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
  }
  // A lengthen or shorten is always straight across: only a slash and spread can turn a corner.
  if (!alter.lengthen) {
    content.push(renderSegmentedControl<AlterEngine.CutShape>({
      options: [
        { value: "straight", text: t("Edit.cutStraight"), label: t("Edit.cutStraightLabel") },
        { value: "l", text: t("Edit.cutL"), label: t("Edit.cutLLabel") },
      ],
      value: AlterEngine.cutShape(),
      onChange: (v) => {
        AlterEngine.setCutShape(v);
        actions.refresh();
        actions.refreshCanvas();
      },
      ariaLabel: t("Edit.cutShape"),
      className: "edit-alter-cut-shape",
    }));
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
  // Which side of the cut moves: the shape comes out the same, but the piece stays put on the side that doesn't.
  if (!alter.lengthen) {
    content.push(textButton({
      text: t("Edit.swapSide"),
      title: t("Edit.swapSideTitle"),
      active: alter.slashSwapped,
      className: "edit-alter-swap-side",
      onclick: () => {
        AlterEngine.swapSide();
        actions.refresh();
        actions.refreshCanvas();
      },
    }));
  }
  // A relief cut only does anything when the cut turns: it keeps a seam in line across it.
  if (alter.spreadType === "pivot" && !alter.lengthen) {
    content.push(textButton({
      text: t("Edit.reliefCut"),
      title: t("Edit.reliefCutTitle"),
      active: AlterEngine.hasRelief(),
      className: "edit-alter-relief",
      onclick: () => {
        AlterEngine.setRelief(!AlterEngine.hasRelief());
        actions.refresh();
        actions.refreshCanvas();
      },
    }));
  }
  // Only a pivot turns about the seam line; a parallel spread moves the whole side.
  if (alter.spreadType !== "parallel") content.push(sa);
  return content;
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
  });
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

  // Picking the grainline: selecting a line on the piece picks it.
  return panDrag(ctx, e, alter.pickingGrain ? (tap) => {
    if (!AlterEngine.pickGrainAt(tap, 10 / zoom)) return;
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
    { icon: "slash_spread", label: t("Edit.slashSpread"), className: "edit-start-slash" },
    { icon: "height", label: t("Edit.lengthenShorten"), className: "edit-start-lengthen", preset: "lengthen" },
  ],
  stepName,
  controls,
  press,
};
