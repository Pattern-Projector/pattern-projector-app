/** Blending between sizes: the size of each blend line, adding and removing blend lines, and why it can't be done. */
import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { renderButton } from "@/components/button";
import { renderDropdown } from "@/components/dropdown";
import type { LineLook } from "@/views/edit/engine/size-outlines";
import { iconButton } from "@/views/edit/toolbar-buttons";
import * as Engine from "@/views/edit/engine";
import { panDrag } from "@/views/edit/gestures/tools/pan";
import { handleTolerance } from "@/views/edit/gestures/hit-test";
import * as AlterEngine from "@/views/edit/alter-engine";
import type { AlterationUi } from "./index";

/** A size's name, with its colour on the piece, and a sample of how its lines are drawn when it's told apart by line style. */
function sizeLabel(name: string, colour: string, look?: LineLook): HTMLElement {
  const dot = el("span", { class: "edit-blend-size-colour", style: `background: ${colour}` });
  if (!look) return el("span", { class: "edit-blend-size-name" }, [dot, name]);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "edit-blend-line-sample");
  svg.setAttribute("viewBox", "0 0 40 8");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  for (const [k, v] of Object.entries({ x1: "0", y1: "4", x2: "40", y2: "4", stroke: "currentColor", "stroke-width": String(Math.min(Math.max(look.width, 1.5), 3)) })) line.setAttribute(k, v);
  if (look.dashes.length > 0) line.setAttribute("stroke-dasharray", look.dashes.map((d) => Math.max(1, d).toFixed(1)).join(" "));
  svg.appendChild(line);
  return el("span", { class: "edit-blend-size-name" }, [dot, svg, name]);
}

/** The view's way of drawing the toolbar and canvas again, from the last time its controls were drawn. */
let viewActions: { refresh: () => void; refreshCanvas: () => void } | null = null;

/** The sizes to pick from. */
function sizeOptions() {
  const choices = AlterEngine.blendSizeChoices();
  return choices.map((s, i) => ({ value: s.id, label: () => sizeLabel(s.name, AlterEngine.sizeColour(i / Math.max(1, choices.length - 1)), s.look) }));
}

/** After a size is picked or a line added or removed: the toolbar says whether it can be done. */
function changed() {
  viewActions?.refresh();
  viewActions?.refreshCanvas();
}

/** The light theme's colours, for controls over the pattern's white page whatever theme the app is in. */
const LIGHT_THEME = "--bg-header:#f5efe4;--text-main:#2c2520;--btn-text:#fffdf8;--text-muted:#6b5d50;--border-main:#cbbba0;--primary:#7341a8;--primary-contrast:#7341a8;--shadow-color:rgba(0,0,0,0.15);--disabled-fg:#9a8c7a;";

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
    const problem = AlterEngine.blendProblem();
    const note = AlterEngine.blendNote();
    viewActions = actions;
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
      ...(note && !problem ? [el("span", { class: "edit-blend-problem" }, [note])] : []),
    ];
  },
  // When the sizes weren't found, a tap on a line picks (or unpicks) its style as one of them.
  press(ctx, e, pt) {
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
