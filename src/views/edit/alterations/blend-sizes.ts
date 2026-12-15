/** Blending between sizes: the size for each measurement the piece uses, and why it can't be done. */
import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { MEASUREMENTS, type Measurement } from "@/lib/pattern-geometry/sizes";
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

/** The choice that has a piece leave a measurement out. */
const SKIP = "skip";

/** The view's way of drawing the toolbar and canvas again, from the last time its controls were drawn. */
let viewActions: { refresh: () => void; refreshCanvas: () => void } | null = null;

/** The sizes to pick from, then leaving a measurement out. */
function sizeOptions() {
  const choices = AlterEngine.blendSizeChoices();
  const sizes = choices.map((s, i) => ({ value: s.id, label: () => sizeLabel(s.name, AlterEngine.sizeColour(i / Math.max(1, choices.length - 1)), s.look) }));
  return [...sizes, { value: SKIP, label: t("Blend.skip") }];
}

/** A size picked for a measurement, or it left out. */
function choose(m: Measurement, id: string) {
  if (id === SKIP) AlterEngine.setBlendUses(m, false);
  else AlterEngine.pickBlendSize(m, id);
  viewActions?.refresh();
  viewActions?.refreshCanvas();
}

/** The light theme's colours, for controls over the pattern's white page whatever theme the app is in. */
const LIGHT_THEME = "--bg-header:#f5efe4;--text-main:#2c2520;--btn-text:#fffdf8;--text-muted:#6b5d50;--border-main:#cbbba0;--primary:#7341a8;--primary-contrast:#7341a8;--shadow-color:rgba(0,0,0,0.15);--disabled-fg:#9a8c7a;";

/** How far apart pickers are kept on screen, in pixels. */
const PICKER_HEIGHT = 40;

/** The pickers beside the level lines on the canvas, and what they were made from (so a drag only moves them). */
let pickerLayer: HTMLElement | null = null;
let pickersMade = "";

/** Puts a picker beside the end of each level line, or takes them away. */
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
  const made = JSON.stringify([options.map((o) => o.value), spots.map((s) => [s.measurement, AlterEngine.blendSizeFor(s.measurement)])]);
  if (made !== pickersMade) {
    pickersMade = made;
    pickerLayer.replaceChildren(
      ...spots.map((s) =>
        el("div", { class: "edit-level-picker", "data-measurement": s.measurement, style: LIGHT_THEME }, [
          renderDropdown(options, AlterEngine.blendSizeFor(s.measurement) ?? SKIP, (id) => choose(s.measurement, id), el("span", { class: "edit-blend-measurement" }, [t(`Blend.${s.measurement}`)]), LIGHT_THEME),
        ]),
      ),
    );
  }
  // From the top down, each at its line, but never closer than a picker's height to the one above.
  let above = -Infinity;
  for (const s of [...spots].sort((a, b) => view.projectToView(new Engine.paperScope!.Point(a.point.x, a.point.y)).y - view.projectToView(new Engine.paperScope!.Point(b.point.x, b.point.y)).y)) {
    const at = view.projectToView(new Engine.paperScope!.Point(s.point.x, s.point.y));
    const y = Math.max(at.y, above + PICKER_HEIGHT);
    above = y;
    const node = pickerLayer.querySelector<HTMLElement>(`[data-measurement="${s.measurement}"]`);
    if (node) {
      node.style.left = `${at.x}px`;
      node.style.top = `${y}px`;
    }
  }
}

AlterEngine.setBlendPickerHook(placePickers);

export const blendSizesUi: AlterationUi = {
  label: () => t("Edit.blendSizes"),
  menu: () => [{ icon: "straighten", label: t("Edit.blendSizes"), className: "edit-start-blend-sizes" }],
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
    const options = sizeOptions();
    // One for each measurement: its size, or not used on this piece. A piece that uses one is that size all over (a sleeve takes the bust).
    const pickers = options.length === 1
      ? []
      : MEASUREMENTS.map((m) => {
          const on = AlterEngine.blendUses(m);
          return el("div", { class: `edit-blend-size${on ? "" : " edit-blend-size-off"}`, "data-measurement": m }, [
            renderDropdown(options, on ? (AlterEngine.blendSizeFor(m) ?? SKIP) : SKIP, (id) => choose(m, id), el("span", { class: "edit-blend-measurement" }, [t(`Blend.${m}`)])),
          ]);
        });
    return [
      ...pickers, ...(problem ? [el("span", { class: "edit-blend-problem", role: "alert" }, [problem])] : []), ...(note && !problem ? [el("span", { class: "edit-blend-problem" }, [note])] : [])];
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
