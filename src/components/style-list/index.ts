import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import { t } from "@/lib/i18n";
import { attachScrollPersistence } from "@/lib/scroll-persistence";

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
    }, [isIsolateActive ? (t("LayerMenu.showAll") || "Show All") : (t("LayerMenu.keepSelected") || "Keep Selected")]);

    const hideSelectedBtn = el("button", {
      class: `btn-ghost keep-selected-btn ${!hasSelection ? "disabled" : ""}`,
      disabled: !hasSelection,
      title: t("LayerMenu.hideSelection") || "Hide Selection",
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
    }, [t("LayerMenu.hideSelection") || "Hide Selection"]);

    const stickyControls = el("div", { class: "shared-sticky-controls" }, [
      toggleAllBtn,
      keepSelectedBtn,
      hideSelectedBtn
    ]);

    container.appendChild(stickyControls);
    container.appendChild(list);

    const selectedStyle = selectedId
      ? styles.find((s) => s.id.split(":::")[0].replace("#", "") === selectedId)
      : null;

    if (selectedStyle) {
      const inspector = el("div", { class: "styles-inspector" });

      const sampleDiv = el("div", { class: "styles-sample" });
      if (selectedStyle.type === "path") {
        if (selectedStyle.fill && (!selectedStyle.stroke || selectedStyle.stroke === "none")) {
          sampleDiv.innerHTML = `<svg width="32" height="20"><rect x="4" y="3" width="24" height="14" fill="${selectedStyle.fill || '#000000'}" rx="2" /></svg>`;
        } else {
          const strokeWidth = selectedStyle.strokeWidthOverride !== undefined ? Number(selectedStyle.strokeWidthOverride) : (parseFloat(String(selectedStyle.width)) || 2);
          const strokeColor = selectedStyle.stroke && selectedStyle.stroke !== "currentColor" ? selectedStyle.stroke : "#000000";
          sampleDiv.innerHTML = `<svg width="32" height="20"><line x1="0" y1="10" x2="32" y2="10" stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-dasharray="${selectedStyle.dash || ''}" /></svg>`;
        }
      } else if (selectedStyle.type === "text") {
        const fontSize = selectedStyle.fontSizeOverride !== undefined ? Number(selectedStyle.fontSizeOverride) : (parseFloat(String(selectedStyle.fontSize)) || 12);
        let displaySize = "0.75rem";
        if (fontSize > 24) displaySize = "1.1rem";
        else if (fontSize > 14) displaySize = "0.9rem";
        const color = selectedStyle.fill && selectedStyle.fill !== 'currentColor' ? selectedStyle.fill : '#000000';
        sampleDiv.innerHTML = `<span style="font-size: ${displaySize}; font-weight: 800; color: ${color};">ABC</span>`;
      } else if (selectedStyle.type === "image") {
        sampleDiv.innerHTML = `<span class="material-symbols-rounded" style="font-size: 1.2rem; color: #000000;">image</span>`;
      }

      inspector.appendChild(el("div", { class: "control-group" }, [
        el("label", {}, ["Style"]),
        sampleDiv
      ]));

      if (selectedStyle.type === "path") {
        const currentWidth = selectedStyle.strokeWidthOverride !== undefined
          ? Number(selectedStyle.strokeWidthOverride)
          : (parseFloat(String(selectedStyle.width)) || 2);
        const stepper = renderStepper(currentWidth, 0.5, 50, (val) => {
          selectedStyle.strokeWidthOverride = val;
          callbacks.onLiveUpdateStyle(selectedId!, false, val);
          const lineEl = sampleDiv.querySelector("line");
          if (lineEl) lineEl.setAttribute("stroke-width", val.toString());
          callbacks.onStyleChange();
        }, 0.5);
        inspector.appendChild(el("div", { class: "control-group" }, [
          el("label", {}, ["Thickness"]),
          stepper
        ]));
      } else if (selectedStyle.type === "text") {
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

      if (selectedStyle.strokeWidthOverride !== undefined || selectedStyle.fontSizeOverride !== undefined) {
        const resetBtn = el("button", {
          class: "btn-ghost icon-only reset-btn",
          title: "Reset to default",
          onclick: () => {
            if (selectedStyle.type === "text") {
              selectedStyle.fontSizeOverride = undefined;
              const defVal = selectedStyle.fontSize || 12;
              callbacks.onLiveUpdateStyle(selectedId!, true, defVal);
            } else {
              selectedStyle.strokeWidthOverride = undefined;
              const defVal = selectedStyle.width || 2;
              callbacks.onLiveUpdateStyle(selectedId!, false, defVal);
            }
            render();
            callbacks.onStyleChange();
          }
        }, [el("span", { class: "material-symbols-rounded" }, ["restart_alt"])]);
        inspector.appendChild(el("div", { class: "control-group" }, [
          el("label", {}, ["\u00A0"]),
          resetBtn
        ]));
      }

      list.appendChild(inspector);
    } else {
      list.appendChild(
        el("span", { class: "styles-empty-hint" }, [
          t("LayerMenu.selectLinesAndTextToKeep") || 'Select all the lines and text you want to keep or hide, then click "Keep Selected" or "Hide Selection"'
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
