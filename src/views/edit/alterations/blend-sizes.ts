/** Blending between sizes: the size of each blend line, adding and removing blend lines, and why it can't be done. */
import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { renderButton } from "@/components/button";
import { renderDropdown } from "@/components/dropdown";
import type { LineLook } from "@/views/edit/engine/size-outlines";
import { lineSample } from "@/views/edit/line-sample";
import { iconButton, textButton } from "@/views/edit/toolbar-buttons";
import * as Engine from "@/views/edit/engine";
import { frameDrag } from "@/views/edit/gestures/tools/frame-drag";
import { panDrag } from "@/views/edit/gestures/tools/pan";
import { handleTolerance, snapTolerance } from "@/views/edit/gestures/hit-test";
import * as AlterEngine from "@/views/edit/alter-engine";
import { withShortcut } from "@/lib/shortcuts";
import type { Press, ToolContext } from "@/views/edit/gestures/drag";
import { cleanUpFirst } from "./clean-up-first";
import type { AlterationUi } from "./index";

/** A size's name, with a sample of how its lines are drawn when it's told apart by line style. */
function sizeLabel(name: string, look?: LineLook): HTMLElement {
  if (!look) return el("span", { class: "edit-blend-size-name" }, [name]);
  return el("span", { class: "edit-blend-size-name" }, [lineSample(look), name]);
}

/** The view's way of drawing the toolbar and canvas again, from the last time its controls were drawn. */
let viewActions: { refresh: () => void; refreshCanvas: () => void } | null = null;

/** The sizes to pick from. */
function sizeOptions() {
  return AlterEngine.blendSizeChoices().map((s) => ({ value: s.id, label: () => sizeLabel(s.name, s.look) }));
}

/** After a size is picked or a line added or removed: the toolbar says whether it can be done. */
function changed() {
  viewActions?.refresh();
  viewActions?.refreshCanvas();
}

/** The light theme's colours, for controls over the pattern's white page whatever theme the app is in. */
const LIGHT_THEME = "--bg-header:#f5efe4;--card-bg:#f5efe4;--text-main:#2c2520;--btn-text:#fffdf8;--text-muted:#6b5d50;--border-main:#cbbba0;--primary:#7341a8;--primary-contrast:#7341a8;--shadow-color:rgba(0,0,0,0.15);--disabled-fg:#9a8c7a;";

/** The controls on the piece, and what they were made from (so a drag only moves them). */
let pickerLayer: HTMLElement | null = null;
let pickersMade = "";

function control(spot: AlterEngine.PickerSpot, options: ReturnType<typeof sizeOptions>): HTMLElement {
  const sizes = AlterEngine.blendLineSizes();
  // One line is the whole piece's size, and can't be removed.
  const only = sizes.length === 1;
  return el("div", { class: "edit-level-picker", "data-line": String(spot.index), style: LIGHT_THEME }, [
    renderDropdown(options, sizes[spot.index] ?? "", (id) => {
      AlterEngine.pickBlendSize(spot.index, id);
      changed();
    }, undefined, LIGHT_THEME),
    ...(only
      ? []
      : [
          renderButton({
            iconOnly: true,
            icon: "close",
            className: "edit-blend-remove-line",
            title: t("Blend.removeLine"),
            label: "",
            ariaLabel: t("Blend.removeLine"),
            onclick: () => {
              AlterEngine.removeBlendLine(spot.index);
              changed();
            },
          }),
        ]),
  ]);
}

/** Puts each blend line's size and remove button at the end of it, or takes them away. */
function placePickers(spots: AlterEngine.PickerSpot[] | null) {
  const view = Engine.paperScope?.view;
  const host = view?.element.parentElement;
  if (!spots || !view || !host) {
    pickerLayer?.remove();
    pickerLayer = null;
    pickersMade = "";
    return;
  }
  if (pickerLayer?.parentElement !== host) {
    pickerLayer?.remove();
    pickerLayer = el("div", { class: "edit-level-pickers" });
    host.appendChild(pickerLayer);
    pickersMade = "";
  }
  const options = sizeOptions();
  const made = JSON.stringify([options.map((o) => o.value), AlterEngine.blendLineSizes()]);
  if (made !== pickersMade) {
    pickersMade = made;
    pickerLayer.replaceChildren(...spots.map((s) => control(s, options)));
  }
  spots.forEach((s, i) => {
    const at = view.projectToView(new Engine.paperScope!.Point(s.point.x, s.point.y));
    const node = pickerLayer!.children[i] as HTMLElement;
    node.style.left = `${at.x}px`;
    node.style.top = `${at.y}px`;
  });
}

AlterEngine.setBlendPickerHook(placePickers);

/** While the sizes' corners are being matched by hand: which to select next, what's left, and Done. */
function matchingControls(): HTMLElement[] {
  const next = AlterEngine.nextToMatch();
  const left = AlterEngine.cornersLeft();
  const size = next ? AlterEngine.blendSizeName(next.id) : "";
  const said = [
    ...(next ? [t(next.same ? "Blend.selectSameCorner" : "Blend.selectCorner").replace("{size}", size)] : []),
    ...(AlterEngine.hasWrongCorner() ? [t("Blend.cornerWrong")] : left > 0 && !next?.same ? [tCount("Blend.cornersLeft", left)] : []),
  ];
  return [
    textButton({
      icon: "check",
      text: t("Common.done"),
      primary: true,
      className: "edit-corners-done",
      onclick: () => {
        AlterEngine.doneMatchingCorners();
        changed();
      },
    }),
    iconButton({
      icon: "delete",
      title: withShortcut(t("Blend.deleteCorner"), "delete"),
      label: t("Common.delete"),
      className: "edit-corners-delete",
      disabled: !AlterEngine.canRemoveCorner(),
      onclick: () => {
        AlterEngine.removeCorner();
        changed();
      },
    }),
    iconButton({
      icon: "reset",
      title: t("Blend.resetCorners"),
      label: t("Common.reset"),
      className: "edit-corners-reset",
      onclick: () => {
        AlterEngine.startCornersAgain();
        changed();
      },
    }),
    el("span", { class: "edit-blend-problem edit-corners-next", role: "status" }, [said.join(" ")]),
  ];
}

/** A press while matching corners: drags a matched one along its line, or selects a corner. */
function matchingPress(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Press {
  const reach = handleTolerance(e);
  const tap = (at: paper.Point) => {
    if (AlterEngine.tapCorner(at, reach)) ctx.redraw();
  };
  const corner = AlterEngine.cornerAt(pt, reach);
  if (!corner) return panDrag(ctx, e, tap);
  ctx.magnifier.updateMagnifier(e);
  const drag = frameDrag(ctx, (at) => AlterEngine.moveCorner(corner.index, corner.size, at, snapTolerance(e)));
  return {
    ...drag,
    end: (ev, at, wasTap) => {
      if (wasTap) {
        drag.cancel();
        ctx.magnifier.hideMagnifier();
        tap(at);
      } else drag.end(ev, at, wasTap);
    },
  };
}

export const blendSizesUi: AlterationUi = {
  label: () => t("Edit.blendSizes"),
  menu: () => [{ group: "fit", icon: "blend_sizes", label: t("Edit.blendSizes"), className: "edit-start-blend-sizes" }],
  controls: (actions) => {
    // The pattern's sizes weren't found: a line of each is selected on the pattern instead.
    if (AlterEngine.blendNeedsSizes()) {
      const picked = AlterEngine.blendPickedCount();
      return [
        el("span", { class: "edit-blend-problem" }, [t("Blend.pickSizes")]),
        ...(picked > 0
          ? [
              el("span", { class: "edit-blend-problem" }, [tCount("Blend.picked", picked)]),
              iconButton({
                icon: "reset",
                title: t("Common.reset"),
                label: t("Common.reset"),
                className: "edit-blend-reset-sizes",
                onclick: () => {
                  AlterEngine.resetBlendSizeLines();
                  actions.refresh();
                  actions.refreshCanvas();
                },
              }),
            ]
          : []),
      ];
    }
    viewActions = actions;
    if (AlterEngine.isMatchingCorners()) return matchingControls();
    const problem = AlterEngine.blendProblem();
    const note = AlterEngine.blendNote();
    const cleanUp = cleanUpFirst(actions);
    return [
      iconButton({
        icon: "add",
        title: t("Blend.addLine"),
        label: t("Blend.addLine"),
        className: "edit-blend-add-line",
        onclick: () => {
          AlterEngine.addBlendLine();
          changed();
        },
      }),
      ...(problem ? [el("span", { class: "edit-blend-problem", role: "alert" }, [problem])] : []),
      ...(AlterEngine.canMatchCorners()
        ? [
            textButton({
              text: t("Blend.matchCorners"),
              title: t("Blend.matchCornersTitle"),
              primary: !!problem,
              className: "edit-match-corners",
              onclick: () => {
                AlterEngine.startMatchingCorners();
                changed();
              },
            }),
          ]
        : []),
      // Outlines drawn again as one line each often match up after all.
      ...(problem && cleanUp
        ? [iconButton({ icon: "cleaning_services", title: t("Edit.cleanUpOffer"), label: t("Edit.cleanUp"), className: "edit-blend-clean-up", onclick: cleanUp })]
        : []),
      ...(note && !problem ? [el("span", { class: "edit-blend-problem" }, [note])] : []),
    ];
  },
  // When the sizes weren't found, a tap on a line picks (or unpicks) its style as one of them.
  press(ctx, e, pt) {
    if (AlterEngine.isMatchingCorners()) return matchingPress(ctx, e, pt);
    if (!AlterEngine.blendNeedsSizes()) return undefined;
    return panDrag(ctx, e, (at) => {
      const item = Engine.findPatternStrokeAtPoint(at, handleTolerance(e));
      if (!item) return;
      AlterEngine.pickBlendSizeLine(item);
      ctx.deps.renderDrawings();
      ctx.deps.refreshUI?.();
    });
  },
};
