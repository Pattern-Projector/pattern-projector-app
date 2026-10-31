import { t } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { state } from "@/state";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import { createScrollFade } from "@/components/toolbar/scroll-fade";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import "@/views/import/toolbar.css";
import "@/components/stepper/index.css";
import type { LineStyle } from "@/components/style-list";

export interface ToolbarActions {
  triggerRender: () => void;
  updateGridLayout: (autoFit?: boolean) => void;
  fitToScreen: () => void;
  refreshView: () => void;
  rotateImage?: () => void;
}

export interface ToolbarState {
  currentLineCount: number;
  currentLineDirection: "column" | "row";
  currentVerticalAlignment: "top" | "bottom";
  currentHorizontalMargin: number;
  currentVerticalMargin: number;
  currentOverlap: number;
  overlapUnit: "pt" | "cm" | "in";
  isDraggingOverlap: boolean;
  currentPageRange: string;
  showAdvancedStitch: boolean;
  exportFormat: "pdf" | "svg";
  pageWidth: number;
  pageHeight: number;
  pageCount: number;
  pageRotation: number;
  lineOffsets: Record<number, number>;
  deletedElementIds: string[];
  elementOverrides?: Record<string, { strokeWidth?: number; fontSize?: number }>;
}

export interface PathListCallbacks {
  getSelectedCount: () => number;
  getDeletedCount: () => number;
  canUndo: () => boolean;
  getMergeConnected?: () => boolean;
  onToggleMergeConnected?: () => void;
  onDeleteSelected: () => void;
  onClearSelection: () => void;
  onUndo: () => void;
  onRestoreAll: () => void;
}

export function createPathList(callbacks: PathListCallbacks) {
  const container = el("div", { class: "shared-tab-container styles-tab-container paths-tab-container" });
  const list = el("div", { class: "styles-controls-content" });

  function render() {
    const savedScrollLeft = list.scrollLeft;
    container.innerHTML = "";
    list.innerHTML = "";

    const selectedCount = callbacks.getSelectedCount();
    const deletedCount = callbacks.getDeletedCount();
    const canUndo = callbacks.canUndo();
    const mergeConnected = callbacks.getMergeConnected ? callbacks.getMergeConnected() : true;

    const mergeBtn = el("button", {
      class: `layer-chip ${mergeConnected ? "active" : ""}`,
      style: "height: 38px;",
      title: "Automatically select connected path segments across stitched pages when you tap a path",
      onclick: () => callbacks.onToggleMergeConnected?.(),
    }, [
      el("span", { class: "material-symbols-rounded", style: "font-size: 16px;" }, [mergeConnected ? "link" : "link_off"]),
      mergeConnected ? "Link Pages: On" : "Link Pages: Off",
    ]);

    const hideBtn = el("button", {
      class: `btn-ghost keep-selected-btn ${selectedCount === 0 ? "disabled" : ""}`,
      disabled: selectedCount === 0,
      title: "Hide Selected",
      onclick: () => callbacks.onDeleteSelected(),
    }, [selectedCount > 0 ? `Hide Selected (${selectedCount})` : "Hide Selected"]);

    const undoBtn = el("button", {
      class: `btn-ghost icon-only ${!canUndo ? "disabled" : ""}`,
      disabled: !canUndo,
      title: "Undo",
      onclick: () => callbacks.onUndo(),
    }, [el("span", { class: "material-symbols-rounded" }, ["undo"])]);

    const restoreBtn = el("button", {
      class: `btn-ghost icon-only ${deletedCount === 0 ? "disabled" : ""}`,
      disabled: deletedCount === 0,
      title: "Restore All",
      onclick: () => callbacks.onRestoreAll(),
    }, [el("span", { class: "material-symbols-rounded" }, ["restart_alt"])]);

    const stickyChildren: HTMLElement[] = [mergeBtn, hideBtn];
    if (selectedCount > 0) {
      stickyChildren.push(
        el("button", {
          class: "btn-ghost keep-selected-btn",
          title: "Clear Selection",
          onclick: () => callbacks.onClearSelection(),
        }, ["Clear Selection"])
      );
    }
    stickyChildren.push(undoBtn, restoreBtn);

    const stickyControls = el("div", { class: "shared-sticky-controls" }, stickyChildren);
    container.appendChild(stickyControls);
    container.appendChild(list);

    const baseInstruction = mergeConnected
      ? 'Tap any path on the pattern to select it across all pages, then click "Hide Selected"'
      : 'Tap individual path segments or text to select, then click "Hide Selected"';
    const hintText = selectedCount > 0
      ? `${selectedCount} ${selectedCount === 1 ? "segment" : "segments"} selected — click "Hide Selected" to hide`
      : deletedCount > 0
        ? `${baseInstruction} (${deletedCount} hidden)`
        : baseInstruction;

    list.appendChild(el("span", { class: "styles-empty-hint" }, [hintText]));
    list.scrollLeft = savedScrollLeft;
    if (typeof requestAnimationFrame !== "undefined") {
      requestAnimationFrame(() => { list.scrollLeft = savedScrollLeft; });
    }
  }

  attachScrollPersistence(list, "import-path-list", "x");
  render();

  return {
    container,
    list,
    update: render,
  };
}

export interface ElementsListCallbacks {
  getMode: () => "style" | "path";
  onSetMode: (mode: "style" | "path") => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  onUndo: () => void;
  onRedo: () => void;
  // Selection
  getSelectedCount: () => number;
  getDeletedCount: () => number;
  getMergeConnected: () => boolean;
  onToggleMergeConnected: () => void;
  onDeleteSelected: () => void;
  onClearSelection: () => void;
  onRestoreAll: () => void;
  getSelectedElementDetails: () => {
    hasPath: boolean;
    hasText: boolean;
    strokeWidth?: number;
    fontSize?: number;
    hasOverride?: boolean;
  };
  onUpdateElementStrokeWidth: (val: number) => void;
  onUpdateElementFontSize: (val: number) => void;
  onResetElementOverrides: () => void;
  // Group
  getStyles: () => LineStyle[];
  getSelectedStyleGroupId: () => string | null;
  onHighlightStyle: (styleGroupId: string | null) => void;
  onStyleChange: () => void;
  onLiveUpdateStyle: (styleGroupId: string, isText: boolean, val: number) => void;
  onClearStyleSelection: () => void;
}

export function createElementsList(callbacks: ElementsListCallbacks) {
  let localSelectedStyleGroupId: string | null = null;
  const container = el("div", { class: "shared-tab-container styles-tab-container elements-tab-container" });
  const list = el("div", { class: "styles-controls-content" });

  const undoBtn = el("button", {
    class: "import-step-dot import-rail-undo disabled",
    title: "Undo (⌘Z / Ctrl+Z)",
    "aria-label": "Undo",
    disabled: true,
    onclick: () => callbacks.onUndo(),
  }, [
    el("span", { class: "material-symbols-rounded import-rail-icon", style: "font-size: 24px;" }, ["undo"]),
    el("span", {}, ["Undo"]),
  ]) as HTMLButtonElement;

  const redoBtn = el("button", {
    class: "import-step-dot import-rail-redo disabled",
    title: "Redo (⇧⌘Z / Ctrl+Y)",
    "aria-label": "Redo",
    disabled: true,
    onclick: () => callbacks.onRedo(),
  }, [
    el("span", { class: "material-symbols-rounded import-rail-icon", style: "font-size: 24px;" }, ["redo"]),
    el("span", {}, ["Redo"]),
  ]) as HTMLButtonElement;

  function render() {
    const savedScrollLeft = list.scrollLeft;
    container.innerHTML = "";
    list.innerHTML = "";

    const mode = callbacks.getMode();
    const canUndo = callbacks.canUndo();
    const canRedo = callbacks.canRedo();

    undoBtn.disabled = !canUndo;
    undoBtn.classList.toggle("disabled", !canUndo);
    redoBtn.disabled = !canRedo;
    redoBtn.classList.toggle("disabled", !canRedo);

    const styleModeBtn = el("button", {
      class: `layer-chip ${mode === "style" ? "active" : ""}`,
      title: "Style Mode: Apply edits to all lines/text sharing this style",
      onclick: () => callbacks.onSetMode("style"),
    }, ["Styles"]);

    const pathModeBtn = el("button", {
      class: `layer-chip ${mode === "path" ? "active" : ""}`,
      title: "Path Mode: Apply edits only to selected lines/text",
      onclick: () => callbacks.onSetMode("path"),
    }, ["Paths"]);

    const modeTogglePill = el("div", { class: "mode-toggle-pill" }, [
      styleModeBtn,
      pathModeBtn,
    ]);

    const styles = callbacks.getStyles();
    const showAllBtn = el("button", {
      class: "btn-ghost icon-only",
      title: t("LayerMenu.showAll") || "Show All",
      onclick: () => {
        callbacks.onHighlightStyle(null);
        styles.forEach((s) => (s.visible = true));
        callbacks.onRestoreAll();
        callbacks.onStyleChange();
        render();
      }
    }, [el("span", { class: "material-symbols-rounded" }, ["visibility"])]);

    if (mode === "style") {
      const selectedId = callbacks.getSelectedStyleGroupId() || localSelectedStyleGroupId;
      const anyBookmarked = styles.some((s) => !!s.bookmarked);
      const hasSelection = anyBookmarked || Boolean(selectedId);

      const isIsolateActive = styles.length > 0 && styles.every((s) => (s.visible !== false) === (!!s.bookmarked || (Boolean(selectedId) && s.id.split(":::")[0].replace("#", "") === selectedId)));
      const keepSelectedBtn = el("button", {
        class: "btn-ghost keep-selected-btn",
        title: isIsolateActive ? (t("LayerMenu.showAll") || "Show All") : (t("LayerMenu.keepSelected") || "Keep Selected"),
        onclick: () => {
          callbacks.onHighlightStyle(null);
          if (isIsolateActive) {
            styles.forEach((s) => (s.visible = true));
          } else {
            styles.forEach((s) => {
              const sid = s.id.split(":::")[0].replace("#", "");
              s.visible = !!s.bookmarked || (Boolean(selectedId) && sid === selectedId);
            });
          }
          callbacks.onStyleChange();
          render();
        }
      }, [isIsolateActive ? (t("LayerMenu.showAll") || "Show All") : (t("LayerMenu.keepSelected") || "Keep Selected")]);

      const hideSelectedBtn = el("button", {
        class: `btn-ghost keep-selected-btn ${!hasSelection ? "disabled" : ""}`,
        disabled: !hasSelection,
        title: t("LayerMenu.hideSelected") || "Hide Selected",
        onclick: () => {
          callbacks.onHighlightStyle(null);
          styles.forEach((s) => {
            const sid = s.id.split(":::")[0].replace("#", "");
            if (s.bookmarked || (selectedId && sid === selectedId)) {
              s.visible = false;
              s.bookmarked = false;
            }
          });
          localSelectedStyleGroupId = null;
          callbacks.onClearStyleSelection();
          callbacks.onStyleChange();
          render();
        }
      }, [t("LayerMenu.hideSelected") || "Hide Selected"]);

      const stickyControls = el("div", { class: "shared-sticky-controls" }, [
        modeTogglePill,
        showAllBtn,
        keepSelectedBtn,
        hideSelectedBtn,
      ]);
      container.appendChild(stickyControls);
      container.appendChild(list);

      const cleanSelectedId = selectedId ? selectedId.split(":::")[0].replace("#", "") : null;
      const selectedStyle = cleanSelectedId
        ? styles.find((s) => s.id.split(":::")[0].replace("#", "") === cleanSelectedId)
        : null;

      if (selectedStyle) {
        const inspector = el("div", { class: "styles-inspector" });

        if (selectedStyle.type === "text") {
          const currentFontSize = selectedStyle.fontSizeOverride !== undefined
            ? Number(selectedStyle.fontSizeOverride)
            : (parseFloat(String(selectedStyle.fontSize)) || 12);
          const stepper = renderStepper(currentFontSize, 4, 144, (val) => {
            selectedStyle.fontSizeOverride = val;
            callbacks.onLiveUpdateStyle(selectedId!, true, val);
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
            onclick: () => {
              selectedStyle.fontSizeOverride = undefined;
              const defVal = selectedStyle.fontSize || 12;
              callbacks.onLiveUpdateStyle(selectedId!, true, defVal);
              callbacks.onStyleChange();
              render();
            }
          }, [el("span", { class: "material-symbols-rounded" }, ["restart_alt"])]);
          inspector.appendChild(el("div", { class: "control-group" }, [
            el("label", {}, ["\u00A0"]),
            resetBtn
          ]));
        }

        if (inspector.children.length > 0) {
          list.appendChild(inspector);
        } else {
          list.appendChild(
            el("span", { class: "styles-empty-hint" }, [
              "Tap any line or text on the pattern to select its style group"
            ])
          );
        }
      } else {
        list.appendChild(
          el("span", { class: "styles-empty-hint" }, [
            "Tap any line or text on the pattern to select its style group"
          ])
        );
      }
    } else {
      // Selection mode
      const selectedCount = callbacks.getSelectedCount();
      const deletedCount = callbacks.getDeletedCount();
      const mergeConnected = callbacks.getMergeConnected();

      const mergeBtn = el("button", {
        class: `layer-chip ${mergeConnected ? "active" : ""}`,
        style: "height: 38px;",
        title: "Automatically select connected path segments across stitched pages when you tap a path",
        onclick: () => callbacks.onToggleMergeConnected(),
      }, [
        el("span", { class: "material-symbols-rounded", style: "font-size: 16px;" }, [mergeConnected ? "link" : "link_off"]),
        mergeConnected ? "Link Pages: On" : "Link Pages: Off",
      ]);

      const hideBtn = el("button", {
        class: `btn-ghost keep-selected-btn ${selectedCount === 0 ? "disabled" : ""}`,
        disabled: selectedCount === 0,
        title: "Hide Selected",
        onclick: () => callbacks.onDeleteSelected(),
      }, [selectedCount > 0 ? `Hide Selected (${selectedCount})` : "Hide Selected"]);

      const stickyChildren: HTMLElement[] = [modeTogglePill, showAllBtn, mergeBtn, hideBtn];
      if (selectedCount > 0) {
        stickyChildren.push(
          el("button", {
            class: "btn-ghost keep-selected-btn",
            title: "Clear Selection",
            onclick: () => callbacks.onClearSelection(),
          }, ["Clear Selection"])
        );
      }

      const stickyControls = el("div", { class: "shared-sticky-controls" }, stickyChildren);
      container.appendChild(stickyControls);
      container.appendChild(list);

      if (selectedCount > 0) {
        const details = callbacks.getSelectedElementDetails();
        const inspector = el("div", { class: "styles-inspector" });

        if (details.hasText && details.fontSize !== undefined) {
          const stepper = renderStepper(details.fontSize, 4, 144, (val) => {
            callbacks.onUpdateElementFontSize(val);
          }, 1);
          inspector.appendChild(el("div", { class: "control-group" }, [
            el("label", {}, ["Font Size"]),
            stepper
          ]));
        }

        if (details.hasOverride) {
          const resetBtn = el("button", {
            class: "btn-ghost icon-only reset-btn",
            title: "Reset element overrides to style default",
            onclick: () => {
              callbacks.onResetElementOverrides();
              render();
            }
          }, [el("span", { class: "material-symbols-rounded" }, ["restart_alt"])]);
          inspector.appendChild(el("div", { class: "control-group" }, [
            el("label", {}, ["\u00A0"]),
            resetBtn
          ]));
        }

        if (inspector.children.length > 0) {
          list.appendChild(inspector);
        } else {
          list.appendChild(
            el("span", { class: "styles-empty-hint" }, [
              `${selectedCount} path${selectedCount === 1 ? "" : "s"} selected`
            ])
          );
        }
      } else {
        const hintText = deletedCount > 0
          ? `Tap paths or text to select — (${deletedCount} hidden)`
          : mergeConnected
          ? 'Tap any path on the pattern to select it across all pages'
          : 'Tap individual path segments or text to select';
        list.appendChild(el("span", { class: "styles-empty-hint" }, [hintText]));
      }
    }
    list.scrollLeft = savedScrollLeft;
    if (typeof requestAnimationFrame !== "undefined") {
      requestAnimationFrame(() => { list.scrollLeft = savedScrollLeft; });
    }
  }

  attachScrollPersistence(list, "import-elements-list", "x");
  render();

  return {
    container,
    list,
    update: render,
    undoBtn,
    redoBtn,
    setSelectedStyleGroupId: (id: string | null) => {
      localSelectedStyleGroupId = id;
      render();
    }
  };
}

import { getWizardSteps } from "./wizard-steps";
import { renderCalibrateControls } from "@/components/calibrate-grid";
import type { ImageEnhanceSettings } from "@/lib/image-unwarp";

export function renderEnhanceMenu(
  enhanceSettings: ImageEnhanceSettings,
  onEnhanceChange: (options?: { cropChanged?: boolean; refreshToolbar?: boolean }) => void
): HTMLElement[] {
  const cropBtn = el("button", {
    class: `layer-chip ${enhanceSettings.cropToGrid ? "active" : ""}`,
    style: "height: 38px;",
    title: "Crop to the calibrated grid area",
    onclick: () => {
      enhanceSettings.cropToGrid = !enhanceSettings.cropToGrid;
      onEnhanceChange({ cropChanged: true, refreshToolbar: true });
    },
  }, [
    el("span", { class: "material-symbols-rounded", style: "font-size: 16px;" }, ["crop"]),
    "Crop to Grid",
  ]);

  const cleanBgBtn = el("button", {
    class: `layer-chip ${enhanceSettings.cleanBackground ? "active" : ""}`,
    style: "height: 38px;",
    title: "Remove shadows and whiten background using SVG blur + divide",
    onclick: () => {
      enhanceSettings.cleanBackground = !enhanceSettings.cleanBackground;
      onEnhanceChange({ cropChanged: false, refreshToolbar: true });
    },
  }, [
    el("span", { class: "material-symbols-rounded", style: "font-size: 16px;" }, ["auto_fix_high"]),
    "Clean Background",
  ]);

  const stickyControls = el("div", {
    class: "shared-sticky-controls",
    style: enhanceSettings.cleanBackground ? "" : "border-right: none; padding-right: 0;",
  }, [cropBtn, cleanBgBtn]);

  const sliderControls: HTMLElement[] = [];
  if (enhanceSettings.cleanBackground) {
    sliderControls.push(
      el("div", { class: "control-group blur-radius-group" }, [
        el("label", {}, ["Blur Radius"]),
        renderStepper(enhanceSettings.blurRadius, 1, 200, (val) => {
          enhanceSettings.blurRadius = val;
          onEnhanceChange({ cropChanged: false, refreshToolbar: false });
        }, 2),
      ]),
      el("div", { class: "control-group contrast-group" }, [
        el("label", {}, ["Contrast"]),
        renderStepper(enhanceSettings.contrast, 1, 10, (val) => {
          enhanceSettings.contrast = val;
          onEnhanceChange({ cropChanged: false, refreshToolbar: false });
        }, 0.25),
      ]),
      el("div", { class: "control-group erode-group" }, [
        el("label", {}, ["Erode"]),
        renderStepper(enhanceSettings.erode, 0, 10, (val) => {
          enhanceSettings.erode = val;
          onEnhanceChange({ cropChanged: false, refreshToolbar: false });
        }, 0.5),
      ])
    );
  }

  return [
    el("div", { class: "shared-tab-container styles-tab-container enhance-tab-container" }, [
      stickyControls,
      ...sliderControls,
    ]),
  ];
}


/**
 * Floating wizard button (bottom right). Reads "Next: <step>" until the last
 * step, where it becomes the primary "Import" / "Export PDF" action.
 * Hidden on the Output (mode choice) step.
 */
export function renderNextButton(
  steps: string[],
  stepIndex: number,
  outputMode: "svg" | "pdf",
  isImage: boolean,
  onNavigate: (index: number) => void,
  onImport: () => void,
  onBack?: () => void,
  onPrintMode?: () => void,
): HTMLElement | null {
  const currentStepName = steps[stepIndex];
  if (currentStepName === "Output") return null;

  const buttons: HTMLElement[] = [];

  if (stepIndex > 0) {
    buttons.push(
      el(
        "button",
        {
          class: "btn-ghost import-back-btn",
          onclick: () => (onBack ? onBack() : onNavigate(Math.max(0, stepIndex - 1))),
        },
        ["Back"],
      )
    );
  }

  const isLast = stepIndex >= steps.length - 1;
  const nextStepRaw = steps[stepIndex + 1] || "";
  const nextStepLabel = nextStepRaw === "Elements" ? "Styles" : nextStepRaw;
  const isPrinting = outputMode === "pdf";
  const actionLabel = isPrinting ? "Export PDF" : "Save";

  const nextBtn = isLast
    ? el("button", { class: "btn-primary import-next-btn", onclick: onImport }, [
        el("span", {}, [actionLabel]),
      ])
    : el(
        "button",
        { class: "btn-primary import-next-btn", onclick: () => onNavigate(stepIndex + 1) },
        [el("span", {}, [`Next: ${nextStepLabel}`])],
      );

  const nextContainerChildren: HTMLElement[] = [];
  if (currentStepName === "Layout" && onPrintMode && !isImage) {
    nextContainerChildren.push(
      el(
        "button",
        {
          class: `btn-ghost import-print-opt-btn ${isPrinting ? "active" : ""}`,
          onclick: onPrintMode,
          title: isPrinting ? "Stitch pattern for projector" : "Skip stitching to print PDF",
        },
        [
          el("span", { class: "material-symbols-rounded", style: "font-size: 18px;" }, [
            isPrinting ? "videocam" : "print",
          ]),
          el("span", {}, [isPrinting ? "Project Pattern" : "Print Pattern"]),
        ]
      )
    );
  }
  nextContainerChildren.push(nextBtn);

  const nextContainer = el("div", { class: "import-next-container" }, nextContainerChildren);
  buttons.push(nextContainer);

  return el("div", { class: "import-bottom-nav" }, buttons);
}

export function renderImportToolbar(
  s: ToolbarState,
  actions: ToolbarActions,
  stepIndex: number,
  outputMode: "svg" | "pdf",
  layerList: HTMLElement,
  lineStyleList: HTMLElement,
  hasLayers: boolean,
  isImage: boolean,
  calibrateSettings: any,
  onNavigate: (index: number) => void,
  onImport: () => void,
  pathList?: HTMLElement | { container: HTMLElement; undoBtn?: HTMLElement; redoBtn?: HTMLElement },
  enhanceSettings?: ImageEnhanceSettings,
  onEnhanceChange?: (options?: { cropChanged?: boolean; refreshToolbar?: boolean }) => void
) {
  const steps = getWizardSteps(outputMode, hasLayers, isImage);
  const stepName = steps[stepIndex];

  const globalActions: HTMLElement[] = [];

  if (isImage && stepName === "Calibrate") {
    const calibrateControls = renderCalibrateControls(calibrateSettings, actions.refreshView, () => {
      if (calibrateSettings) {
        const container = document.querySelector(".import-wizard-body") as HTMLElement;
        const w = container?.clientWidth || window.innerWidth;
        const h = container?.clientHeight || window.innerHeight;
        const padding = Math.min(w, h) * 0.05;
        calibrateSettings.points = [
          { x: padding, y: padding },
          { x: w - padding, y: padding },
          { x: w - padding, y: h - padding },
          { x: padding, y: h - padding }
        ];
      }
    });
    
    const rotateBtn = el("button", {
      class: "btn-ghost icon-only",
      title: "Rotate 90°",
      onclick: () => {
        if ((actions as any).rotateImage) {
          (actions as any).rotateImage();
        }
      },
    }, [el("span", { class: "material-symbols-rounded" }, ["rotate_right"])]);
    
    globalActions.unshift(...calibrateControls, rotateBtn);
  }

  const railItems: HTMLElement[] = [];
  if (stepName !== "Output") {
    const isPrinting = outputMode === "pdf";
    railItems.push(
      el("button", {
        class: "import-step-dot import-rail-import",
        title: isPrinting ? "Export PDF" : "Save",
        "aria-label": isPrinting ? "Export PDF" : "Save",
        onclick: onImport,
      }, [
        el("span", { class: "material-symbols-rounded import-rail-icon", style: "font-size: 28px;" }, [
          isPrinting ? "download" : "save",
        ]),
        el("span", {}, [isPrinting ? "Export" : "Save"]),
      ])
    );

    const undoEl = (pathList && !(pathList instanceof HTMLElement)) ? (pathList as any).undoBtn : undefined;
    const redoEl = (pathList && !(pathList instanceof HTMLElement)) ? (pathList as any).redoBtn : undefined;
    if (stepName === "Elements" && undoEl && redoEl) {
      railItems.push(undoEl, redoEl);
    }
  }

  state.headerToolbar = el("div", { class: "rail-toolbar import-wizard-header" }, railItems);
  state.headerActions = globalActions;

  let content: HTMLElement[] = [];
  if (stepName === "Output" || stepName === "Import" || stepName === "Export") {
    content = [];
  } else if (stepName === "Layout") {
    content = renderStitchMenu(s, actions);
  } else if (stepName === "Layers") {
    content = [layerList];
  } else if (stepName === "Styles") {
    content = [lineStyleList];
  } else if (stepName === "Paths" && pathList) {
    const pContainer = (pathList && !(pathList instanceof HTMLElement)) ? (pathList as any).container : pathList;
    content = [pContainer];
  } else if (stepName === "Elements") {
    const pContainer = (pathList && !(pathList instanceof HTMLElement)) ? (pathList as any).container : pathList;
    content = [pContainer || lineStyleList];
  } else if (stepName === "Enhance" && enhanceSettings && onEnhanceChange) {
    content = renderEnhanceMenu(enhanceSettings, onEnhanceChange);
  }

  if (content.length === 0) {
     return el("div", { class: "app-toolbar", style: "display: none;" });
  }

  const scrollContainer = el("div", { class: "toolbar-menu-content" }, content);
  createScrollFade(scrollContainer, "x");
  attachScrollPersistence(scrollContainer, `import-toolbar-${stepName}`, "x");


  return el("div", { class: "app-toolbar" }, [
    el("div", { class: "toolbar-section" }, [scrollContainer])
  ]);
}

export function renderStitchMenu(s: ToolbarState, actions: ToolbarActions) {
  return [
    el("div", { class: "control-group" }, [
      el("label", {}, [t("StitchMenu.pageRange") || "Page Range"]),
      el("input", {
        type: "text",
        value: s.currentPageRange,
        placeholder: "e.g. 1-5,>,6",
        class: "technical-input",
        oninput: (e: any) => {
          s.currentPageRange = e.target.value;
          actions.triggerRender();
        },
      }),
    ]),
    el("div", { class: "control-group" }, [
      el("label", {}, [
        s.currentLineDirection === "column"
          ? (t("StitchMenu.columnCount") || "Columns")
          : (t("StitchMenu.rowCount") || "Rows"),
      ]),
      renderStepper(s.currentLineCount, 1, Math.max(1, s.pageCount), (val) => {
        s.currentLineCount = val;
        actions.updateGridLayout(false);
      }),
    ]),
    el("div", { style: "display: flex; align-items: flex-start; gap: 0.5rem;" }, [
      el("div", { class: "control-group overlap-group" }, [
        el("label", {}, ["Overlap"]),
        el("div", { style: "display: flex; gap: 0.25rem;" }, [
          (() => {
            const conversion = s.overlapUnit === 'in' ? 72 : s.overlapUnit === 'cm' ? 72 / 2.54 : 1;
            const stepAmount = 1;
            const pageWidthPt = s.pageWidth * (72 / 96);
            const pageHeightPt = s.pageHeight * (72 / 96);
            return renderStepper(Number((s.currentOverlap / conversion).toFixed(2)), 0, Number((Math.min(pageWidthPt - 1, pageHeightPt - 1) / conversion).toFixed(2)), (val) => {
              s.currentOverlap = val * conversion;
              s.currentHorizontalMargin = val * conversion;
              s.currentVerticalMargin = val * conversion;
              
              const hInput = document.querySelector(".h-margin-group .stepper-input") as HTMLInputElement;
              const vInput = document.querySelector(".v-margin-group .stepper-input") as HTMLInputElement;
              if (hInput) hInput.value = val.toString();
              if (vInput) vInput.value = val.toString();

              actions.updateGridLayout(false);
            }, stepAmount);
          })(),
          renderDropdown(
            [
              { value: "pt", label: "pt" },
              { value: "cm", label: "cm" },
              { value: "in", label: "in" },
            ],
            s.overlapUnit || "pt",
            (val) => {
              s.overlapUnit = val as any;
              actions.refreshView();
            }
          )
        ])
      ]),
      el("div", { class: "control-group" }, [
        el("label", {}, ["Drag"]),
        el("button", {
          class: `btn-ghost stitch-drag-btn ${s.isDraggingOverlap ? "active" : ""}`,
          style: "height: 38px; width: 38px; display: grid; place-content: center;",
          title: t("StitchMenu.dragOverlap") || "Drag pages to adjust overlap",
          onclick: (e: MouseEvent) => {
            s.isDraggingOverlap = !s.isDraggingOverlap;
            const btn = e.currentTarget as HTMLElement;
            btn.classList.toggle("active", s.isDraggingOverlap);
            const icon = btn.querySelector(".material-symbols-rounded");
            if (icon) {
              icon.textContent = s.isDraggingOverlap ? "pan_tool_alt" : "open_with";
            }
            actions.updateGridLayout(false);
          },
        }, [
          el("span", { class: "material-symbols-rounded" }, 
            [s.isDraggingOverlap ? "pan_tool_alt" : "open_with"]
          )
        ]),
      ]),
    ]),
    el("div", { class: "control-group" }, [
      el("label", {}, ["More"]),
      el(
        "button",
        {
          class: `btn-ghost toggle-advanced ${s.showAdvancedStitch ? "active" : ""}`,
          title: t("StitchMenu.advancedOptions") || "Advanced options",
          onclick: () => {
            s.showAdvancedStitch = !s.showAdvancedStitch;
            actions.refreshView();
            if (s.showAdvancedStitch) {
              setTimeout(() => {
                const container = document.querySelector(".app-toolbar .toolbar-menu-content");
                if (container && container.scrollWidth > container.clientWidth) {
                  if (typeof container.scrollBy === "function") {
                    container.scrollBy({ left: 120, behavior: "smooth" });
                  } else {
                    container.scrollLeft += 120;
                  }
                }
              }, 100);
            }
          },
        },
        [el("span", { class: "material-symbols-rounded" }, ["tune"])],
      ),
    ]),
    s.showAdvancedStitch
      ? el("div", { class: "advanced-controls" }, [
          el("div", { class: "control-group" }, [
            el("label", {}, ["Order"]),
            renderDropdown(
              [
                { value: "column", label: t("StitchMenu.columnCount") || "Columns" },
                { value: "row", label: t("StitchMenu.rowCount") || "Rows" },
              ],
              s.currentLineDirection,
              (val) => {
                s.currentLineDirection = val as any;
                actions.updateGridLayout(false);
                actions.refreshView();
              },
            ),
          ]),
          el("div", { class: "control-group" }, [
            el("label", {}, ["Alignment"]),
            renderDropdown(
              [
                { value: "top", label: t("StitchMenu.topAlignment") || "Top" },
                { value: "bottom", label: t("StitchMenu.bottomAlignment") || "Bottom" },
              ],
              s.currentVerticalAlignment,
              (val) => {
                s.currentVerticalAlignment = val as any;
                actions.updateGridLayout(false);
                actions.refreshView();
              },
            ),
          ]),
            el("div", { class: "control-group h-margin-group" }, [
            el("label", {}, [t("StitchMenu.horizontal") || "Horizontal"]),
            (() => {
              const conversion = s.overlapUnit === 'in' ? 72 : s.overlapUnit === 'cm' ? 72 / 2.54 : 1;
              const stepAmount = 1;
              const pageWidthPt = s.pageWidth * (72 / 96);
              return renderStepper(Number((s.currentHorizontalMargin / conversion).toFixed(2)), 0, Number(((pageWidthPt - 1) / conversion).toFixed(2)), (val) => {
                s.currentHorizontalMargin = val * conversion;
                actions.updateGridLayout(false);
              }, stepAmount);
            })()
          ]),
          el("div", { class: "control-group v-margin-group" }, [
            el("label", {}, [t("StitchMenu.vertical") || "Vertical"]),
            (() => {
              const conversion = s.overlapUnit === 'in' ? 72 : s.overlapUnit === 'cm' ? 72 / 2.54 : 1;
              const stepAmount = 1;
              const pageHeightPt = s.pageHeight * (72 / 96);
              return renderStepper(Number((s.currentVerticalMargin / conversion).toFixed(2)), 0, Number(((pageHeightPt - 1) / conversion).toFixed(2)), (val) => {
                s.currentVerticalMargin = val * conversion;
                actions.updateGridLayout(false);
              }, stepAmount);
            })()
          ]),
          el("div", { class: "control-group" }, [
            el("label", {}, ["Rotate"]),
            el("button", {
              class: "btn-ghost icon-only",
              onclick: () => {
                s.pageRotation = ((s.pageRotation || 0) + 90) % 360;
                actions.triggerRender();
              }
            }, [
              el("span", { class: "material-symbols-rounded" }, ["rotate_right"])
            ])
          ]),
        ])
      : el("span", {}, []),
  ];
}
