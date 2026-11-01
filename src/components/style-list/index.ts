import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import { t } from "@/lib/i18n";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { renderSelectionBar, selectionHint, type SelectionBarCallbacks } from "@/components/selection-bar";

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

export interface StyleListCallbacks {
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

/** A small preview of a style (line, fill, text or image) for the inspector. */
export function renderStyleSwatch(style: LineStyle): HTMLElement {
  const sampleDiv = el("div", { class: "styles-sample" });
  if (style.type === "path") {
    if (style.fill && (!style.stroke || style.stroke === "none")) {
      sampleDiv.innerHTML = `<svg width="32" height="20"><rect x="4" y="3" width="24" height="14" fill="${style.fill || "#000000"}" rx="2" /></svg>`;
    } else {
      const strokeWidth = style.strokeWidthOverride !== undefined ? Number(style.strokeWidthOverride) : (parseFloat(String(style.width)) || 2);
      const strokeColor = style.stroke && style.stroke !== "currentColor" ? style.stroke : "#000000";
      sampleDiv.innerHTML = `<svg width="32" height="20"><line x1="0" y1="10" x2="32" y2="10" stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-dasharray="${style.dash || ""}" /></svg>`;
    }
  } else if (style.type === "text") {
    const fontSize = style.fontSizeOverride !== undefined ? Number(style.fontSizeOverride) : (parseFloat(String(style.fontSize)) || 12);
    let displaySize = "0.75rem";
    if (fontSize > 24) displaySize = "1.1rem";
    else if (fontSize > 14) displaySize = "0.9rem";
    const color = style.fill && style.fill !== "currentColor" ? style.fill : "#000000";
    sampleDiv.innerHTML = `<span style="font-size: ${displaySize}; font-weight: 800; color: ${color};">ABC</span>`;
  } else if (style.type === "image") {
    sampleDiv.innerHTML = `<span class="material-symbols-rounded" style="font-size: 1.2rem; color: #000000;">image</span>`;
  }
  return sampleDiv;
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
        }, [t("LayerMenu.noLayers") || "No styles available"])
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
      title: anyVisible ? (t("LayerMenu.hideAll") || "Hide All") : (t("LayerMenu.showAll") || "Show All"),
      onclick: () => {
        if (callbacks.onHighlightStyle) callbacks.onHighlightStyle(null);
        const target = !anyVisible;
        styles.forEach((s) => (s.visible = target));
        render();
        callbacks.onStyleChange();
      }
    }, [el("span", { class: "material-symbols-rounded" }, [anyVisible ? "visibility_off" : "visibility"])]);

    const isIsolateActive = styles.length > 0 && styles.every((s) => (s.visible !== false) === (!!s.bookmarked || (Boolean(selectedId) && s.id.split(":::")[0].replace("#", "") === selectedId)));

    const keepSelectedBtn = el("button", {
      class: "btn-ghost keep-selected-btn",
      title: isIsolateActive ? (t("LayerMenu.showAll") || "Show All") : (t("LayerMenu.keepSelected") || "Keep Selected"),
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
    }, [isIsolateActive ? (t("LayerMenu.showAll") || "Show All") : (t("LayerMenu.keep") || "Keep")]);

    const hideSelectedBtn = el("button", {
      class: `btn-ghost keep-selected-btn ${!hasSelection ? "disabled" : ""}`,
      disabled: !hasSelection,
      title: t("LayerMenu.hideSelected") || "Hide Selected",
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
    }, [t("LayerMenu.hide") || "Hide"]);

    const selectedGroup = el("div", { class: "control-group selected-actions-group" }, [
      el("label", {}, [t("LayerMenu.selected") || "Selected"]),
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
      const inspector = el("div", { class: "styles-inspector" });

      const sampleDiv = renderStyleSwatch(selectedStyle);

      inspector.appendChild(el("div", { class: "control-group" }, [
        el("label", {}, ["Style"]),
        sampleDiv
      ]));

      if (selectedStyle.type === "text") {
        const currentFontSize = selectedStyle.fontSizeOverride !== undefined
          ? Number(selectedStyle.fontSizeOverride)
          : (parseFloat(String(selectedStyle.fontSize)) || 12);
        const stepper = renderStepper(currentFontSize, 4, 144, (val) => {
          selectedStyle.fontSizeOverride = val;
          callbacks.onLiveUpdateStyle(selectedId!, true, val);
          const spanEl = sampleDiv.querySelector("span");
          if (spanEl) {
            let displaySize = "0.75rem";
            if (val > 24) displaySize = "1.1rem";
            else if (val > 14) displaySize = "0.9rem";
            spanEl.style.fontSize = displaySize;
          }
          callbacks.onStyleChange();
        }, 1);
        inspector.appendChild(el("div", { class: "control-group" }, [
          el("label", {}, ["Font Size"]),
          stepper
        ]));
      }

      if (selectedStyle.type === "text" && selectedStyle.fontSizeOverride !== undefined) {
        const resetBtn = el("button", {
          class: "btn-ghost icon-only reset-btn",
          title: "Reset to default",
          "data-label": "Reset",
          onclick: () => {
            selectedStyle.fontSizeOverride = undefined;
            const defVal = selectedStyle.fontSize || 12;
            callbacks.onLiveUpdateStyle(selectedId!, true, defVal);
            callbacks.onStyleChange();
            render();
          }
        }, [el("span", { class: "material-symbols-rounded" }, ["restart_alt"])]);
        inspector.appendChild(el("div", { class: "control-group" }, [
          el("label", { class: "label-spacer" }, ["\u00A0"]),
          resetBtn
        ]));
      }

      list.appendChild(inspector);
    } else {
      list.appendChild(
        el("span", { class: "styles-empty-hint" }, [
          callbacks.selectionBar ? selectionHint("styles") : t("LayerMenu.selectLinesAndTextToKeep")
        ])
      );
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
