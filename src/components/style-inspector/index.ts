import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";

export interface LineStyle {
  id: string;
  type: "path" | "text" | "image";
  visible?: boolean;
  bookmarked?: boolean;
  fontSize?: number;
  width?: number;
  fontSizeOverride?: number;
  strokeWidthOverride?: number;
  fill?: string;
  stroke?: string;
  dash?: string;
}

/** Limits for a font size stepper. They always include the current size, so small text can be stepped back. */
export function fontSizeLimits(current: number): { min: number; max: number } {
  return { min: Math.min(1, current), max: Math.max(144, current) };
}

/** Reset button that puts a text's size back to the one in the file. */
export function renderResetSize(title: string, onReset: () => void): HTMLElement {
  const resetBtn = el("button", {
    class: "btn-ghost icon-only reset-btn",
    title,
    "data-label": t("Common.reset"),
    onclick: onReset,
  }, [icon("restart_alt")]);
  return el("div", { class: "control-group" }, [
    el("label", { class: "label-spacer" }, ["\u00A0"]),
    resetBtn
  ]);
}

/** Size controls for the selected text style, or null when there are none. */
export function renderStyleInspector(
  selectedStyle: LineStyle,
  selectedId: string,
  callbacks: {
    onLiveUpdateStyle: (styleGroupId: string, isText: boolean, val: number) => void;
    onStyleChange: () => void;
  },
  render: () => void,
): HTMLElement | null {
  const inspector = el("div", { class: "styles-inspector" });

  if (selectedStyle.type === "text") {
    const currentFontSize = selectedStyle.fontSizeOverride !== undefined
      ? Number(selectedStyle.fontSizeOverride)
      : (parseFloat(String(selectedStyle.fontSize)) || 12);
    const limits = fontSizeLimits(currentFontSize);
    const stepper = renderStepper(currentFontSize, limits.min, limits.max, (val) => {
      selectedStyle.fontSizeOverride = val;
      callbacks.onLiveUpdateStyle(selectedId, true, val);
      callbacks.onStyleChange();
    }, 1, false, undefined, { prefix: t("Common.size") });
    inspector.appendChild(el("div", { class: "control-group" }, [
      el("label", {}, [t("Core.fontSize")]),
      stepper
    ]));
  }

  if (selectedStyle.type === "text" && selectedStyle.fontSizeOverride !== undefined) {
    inspector.appendChild(renderResetSize(t("Core.resetToDefault"), () => {
      selectedStyle.fontSizeOverride = undefined;
      const defVal = selectedStyle.fontSize || 12;
      callbacks.onLiveUpdateStyle(selectedId, true, defVal);
      callbacks.onStyleChange();
      render();
    }));
  }

  return inspector.children.length > 0 ? inspector : null;
}
