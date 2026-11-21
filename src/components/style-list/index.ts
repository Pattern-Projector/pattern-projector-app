import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import { t } from "@/lib/i18n";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { renderSelectionBar, type SelectionBarCallbacks } from "@/components/selection-bar";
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

interface StyleListCallbacks {
  onStyleChange: () => void;
  onHighlightStyle: (styleGroupId: string | null) => void;
  onLiveUpdateStyle: (styleGroupId: string, isText: boolean, val: number) => void;
  getSelectedStyleGroupId?: () => string | null;
  onClearSelection?: () => void;
  /** Shared Styles + Paths selection controls; replaces Hide All / Hide Selected when given. */
  selectionBar?: SelectionBarCallbacks;
  /** Undo / redo shown after the selection controls (with selectionBar). */
  getHistoryButtons?: () => HTMLElement;
}

export function createStyleList(
  getStyles: () => LineStyle[],
  callbacks: StyleListCallbacks
) {
  let localSelectedStyleGroupId: string | null = null;
  const container = el("div", { class: "shared-tab-container styles-tab-container" });
  const list = el("div", { class: "styles-controls-content" });

  function render() {
    const savedScrollLeft = list.scrollLeft;
    container.innerHTML = "";
    list.innerHTML = "";
    const styles = getStyles();

    if (styles.length === 0) {
      container.appendChild(
        el("div", {
          style: "padding: 0.5rem; color: var(--text-muted); font-style: italic; font-size: 0.85rem;"
        }, [t("LayerMenu.noLayers")])
      );
      return;
    }

    const anyVisible = styles.some((s) => s.visible !== false);
    const selectedId = callbacks.getSelectedStyleGroupId
      ? callbacks.getSelectedStyleGroupId()
      : localSelectedStyleGroupId;
    const anyBookmarked = styles.some((s) => !!s.bookmarked);
    const hasSelection = anyBookmarked || Boolean(selectedId);

    const toggleAllBtn = el("button", {
      class: "btn-ghost icon-only",
      title: anyVisible ? (t("Common.hideAll")) : (t("Common.showAll")),
      onclick: () => {
        if (callbacks.onHighlightStyle) callbacks.onHighlightStyle(null);
        const target = !anyVisible;
        styles.forEach((s) => (s.visible = target));
        render();
        callbacks.onStyleChange();
      }
    }, [icon(anyVisible ? "visibility_off" : "visibility")]);

    const isIsolateActive = styles.length > 0 && styles.every((s) => (s.visible !== false) === (!!s.bookmarked || (Boolean(selectedId) && s.id.split(":::")[0].replace("#", "") === selectedId)));

    const keepSelectedBtn = el("button", {
      class: "btn-ghost keep-selected-btn",
      title: isIsolateActive ? (t("Common.showAll")) : (t("Common.showOnly")),
      onclick: () => {
        if (callbacks.onHighlightStyle) callbacks.onHighlightStyle(null);
        if (isIsolateActive) {
          styles.forEach((s) => (s.visible = true));
        } else {
          styles.forEach((s) => {
            const sid = s.id.split(":::")[0].replace("#", "");
            s.visible = !!s.bookmarked || (Boolean(selectedId) && sid === selectedId);
          });
        }
        render();
        callbacks.onStyleChange();
      }
    }, [isIsolateActive ? (t("Common.showAll")) : (t("Common.showOnly"))]);

    const hideSelectedBtn = el("button", {
      class: `btn-ghost keep-selected-btn ${!hasSelection ? "disabled" : ""}`,
      disabled: !hasSelection,
      title: t("Common.hide"),
      onclick: () => {
        if (callbacks.onHighlightStyle) callbacks.onHighlightStyle(null);
        styles.forEach((s) => {
          const sid = s.id.split(":::")[0].replace("#", "");
          if (s.bookmarked || (selectedId && sid === selectedId)) {
            s.visible = false;
            s.bookmarked = false;
          }
        });
        localSelectedStyleGroupId = null;
        if (callbacks.onClearSelection) callbacks.onClearSelection();
        render();
        callbacks.onStyleChange();
      }
    }, [t("Common.hide")]);

    const selectedGroup = el("div", { class: "control-group selected-actions-group" }, [
      el("label", {}, [t("LayerMenu.selected")]),
      el("div", { class: "selected-btn-group" }, [
        keepSelectedBtn,
        hideSelectedBtn
      ])
    ]);

    const stickyControls = el("div", { class: "shared-sticky-controls" }, callbacks.selectionBar
      ? [
          ...renderSelectionBar(callbacks.selectionBar),
          ...(callbacks.getHistoryButtons ? [callbacks.getHistoryButtons()] : []),
        ]
      : [toggleAllBtn, selectedGroup]);

    container.appendChild(stickyControls);
    container.appendChild(list);

    const selectedStyle = selectedId
      ? styles.find((s) => s.id.split(":::")[0].replace("#", "") === selectedId)
      : null;

    if (selectedStyle) {
      const inspector = renderStyleInspector(selectedStyle, selectedId!, callbacks, render);
      if (inspector) list.appendChild(inspector);
    }
    list.scrollLeft = savedScrollLeft;
    if (typeof requestAnimationFrame !== "undefined") {
      requestAnimationFrame(() => {
        list.scrollLeft = savedScrollLeft;
      });
    }
  }

  attachScrollPersistence(list, "shared-list-styles", "x");
  render();

  return {
    container,
    list,
    update: render,
    setSelectedStyleGroupId: (id: string | null) => {
      localSelectedStyleGroupId = id;
      render();
    }
  };
}

/** Reset button that puts a text's size back to the one in the file. */
/** Limits for a font size stepper. They always include the current size, so small text can be stepped back. */
export function fontSizeLimits(current: number): { min: number; max: number } {
  return { min: Math.min(1, current), max: Math.max(144, current) };
}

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
  callbacks: Pick<StyleListCallbacks, "onLiveUpdateStyle" | "onStyleChange">,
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
