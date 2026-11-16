import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";

/** How far (px) above the bust template the buttons sit. */
const GAP = 10;
const EDGE_MARGIN = 4;

/**
 * Bust alteration: small Rotate and Flip buttons above the template when the user taps inside it.
 * They go when the user taps elsewhere, switches style, or ends the alteration.
 */
export function createTemplateActions(deps: {
  workspace: HTMLElement;
  renderDrawings: () => void;
}) {
  const rotateBtn = el("button", {
    type: "button",
    class: "btn-ghost icon-only edit-template-rotate",
    title: t("Common.rotateRight"),
    "data-label": t("Common.rotate"),
    onclick: () => {
      AlterEngine.rotateBustTemplate(90);
      deps.renderDrawings();
    },
  }, [icon("rotate_right")]);

  const flipBtn = el("button", {
    type: "button",
    class: "btn-ghost icon-only edit-template-flip",
    title: t("Common.flipHorizontal"),
    "data-label": t("Common.flipH"),
    onclick: () => {
      AlterEngine.flipBustTemplate();
      deps.renderDrawings();
    },
  }, [icon("flip")]);

  const box = el("div", { class: "edit-template-actions", role: "group", "aria-label": t("Edit.bustAdjustment") }, [rotateBtn, flipBtn]);
  // Presses are for the buttons, not the pattern under them.
  box.addEventListener("pointerdown", (e) => e.stopPropagation());
  box.addEventListener("pointerup", (e) => e.stopPropagation());

  /** Shows the buttons above the selected bust template, inside the workspace, or hides them. */
  const sync = () => {
    const area = AlterEngine.bustTemplateArea();
    if (!AlterEngine.alterState.templateSelected || !area || !Engine.paperScope) {
      box.remove();
      return;
    }
    if (!box.isConnected) deps.workspace.appendChild(box);
    const view = Engine.paperScope.view;
    const topCentre = view.projectToView(new Engine.paperScope.Point(area.bounds.center.x, area.bounds.top));
    const bottomCentre = view.projectToView(new Engine.paperScope.Point(area.bounds.center.x, area.bounds.bottom));
    const wsW = deps.workspace.clientWidth;
    const wsH = deps.workspace.clientHeight;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    // Stay clear of the floating top toolbar if it sits over the workspace.
    const strip = deps.workspace.parentElement?.querySelector<HTMLElement>(".edit-panel-strip:not(.is-empty)");
    const stripClear = strip ? Math.max(0, strip.getBoundingClientRect().bottom - deps.workspace.getBoundingClientRect().top) : 0;
    let left = topCentre.x;
    let top = topCentre.y - GAP;
    const minTop = h + EDGE_MARGIN + stripClear;
    if (top < minTop && bottomCentre.y + GAP + h <= wsH - EDGE_MARGIN) {
      top = bottomCentre.y + GAP + h;
    }
    if (wsW > 0 && w > 0) {
      const minLeft = w / 2 + EDGE_MARGIN;
      left = Math.min(Math.max(left, minLeft), Math.max(minLeft, wsW - w / 2 - EDGE_MARGIN));
    }
    if (wsH > 0 && h > 0) {
      top = Math.min(Math.max(top, minTop), Math.max(minTop, wsH - EDGE_MARGIN));
    }
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
  };

  return {
    sync,
    destroy: () => box.remove(),
  };
}

export type TemplateActions = ReturnType<typeof createTemplateActions>;
