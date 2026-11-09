import { t, tCount } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { state } from "@/state";
import { renderDropdown } from "@/components/dropdown";
import { renderUnitToggle } from "@/components/segmented-control/units";
import { renderStepper } from "@/components/stepper";
import { createScrollFade } from "@/components/toolbar/scroll-fade";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import "@/views/import/toolbar.css";
import "@/components/stepper/index.css";
import { renderStyleInspector, type LineStyle } from "@/components/style-list";
import {
  renderSelectionBar,
  createHistoryButtons,
  selectionHint,
  type SelectionBarCallbacks,
} from "@/components/selection-bar";
import {
  renderAppearanceTabs,
  resolveAppearanceTab,
  type AppearanceTab,
} from "@/components/appearance-tabs";

export interface ToolbarActions {
  triggerRender: () => void;
  updateGridLayout: (autoFit?: boolean) => void;
  fitToScreen: () => void;
  refreshView: () => void;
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

interface PathListCallbacks {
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
      style: "height: 44px;",
      title: t("Import.linkPagesTitle"),
      onclick: () => callbacks.onToggleMergeConnected?.(),
    }, [
      el("span", { class: "material-symbols-rounded", style: "font-size: 16px;" }, [mergeConnected ? "link" : "link_off"]),
      mergeConnected ? t("Import.linkPagesOn") : t("Import.linkPagesOff"),
    ]);

    const hideBtn = el("button", {
      class: `btn-ghost keep-selected-btn ${selectedCount === 0 ? "disabled" : ""}`,
      disabled: selectedCount === 0,
      title: t("LayerMenu.hideSelected"),
      onclick: () => callbacks.onDeleteSelected(),
    }, [selectedCount > 0 ? t("Import.hideCount").replace("{n}", String(selectedCount)) : t("LayerMenu.hide")]);

    const selectedGroup = el("div", { class: "control-group selected-actions-group" }, [
      el("label", {}, [selectedCount > 0 ? t("Select.selectedCount").replace("{n}", String(selectedCount)) : t("LayerMenu.selected")]),
      el("div", { class: "selected-btn-group" }, [
        hideBtn,
        ...(selectedCount > 0 ? [
          el("button", {
            class: "btn-ghost keep-selected-btn",
            title: t("LayerMenu.clearSelection"),
            onclick: () => callbacks.onClearSelection(),
          }, [t("LayerMenu.clear")])
        ] : [])
      ]),
    ]);

    const undoBtn = el("button", {
      class: `btn-ghost icon-only ${!canUndo ? "disabled" : ""}`,
      disabled: !canUndo,
      title: t("Edit.undo"),
      onclick: () => callbacks.onUndo(),
    }, [el("span", { class: "material-symbols-rounded" }, ["undo"])]);

    const restoreBtn = el("button", {
      class: `btn-ghost icon-only ${deletedCount === 0 ? "disabled" : ""}`,
      disabled: deletedCount === 0,
      title: t("Import.restoreAll"),
      onclick: () => callbacks.onRestoreAll(),
    }, [el("span", { class: "material-symbols-rounded" }, ["restart_alt"])]);

    const stickyChildren: HTMLElement[] = [selectedGroup, mergeBtn, undoBtn, restoreBtn];

    const stickyControls = el("div", { class: "shared-sticky-controls" }, stickyChildren);
    container.appendChild(stickyControls);
    container.appendChild(list);

    const baseInstruction = mergeConnected
      ? t("Import.hintLinked")
      : t("Import.hintSegments");
    const hintText = selectedCount > 0
      ? tCount("Import.segmentsSelected", selectedCount)
      : deletedCount > 0
        ? t("Import.hiddenSuffix").replace("{text}", baseInstruction).replace("{n}", String(deletedCount))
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

interface ElementsListCallbacks {
  getMode: () => "style" | "path";
  onSetMode: (mode: "style" | "path") => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  onUndo: () => void;
  onRedo: () => void;
  // Selection
  getSelectedCount: () => number;
  getDeletedCount: () => number;
  /** Connected paths are always linked across pages now; kept optional for older callers. */
  getMergeConnected?: () => boolean;
  onToggleMergeConnected?: () => void;
  onDeleteSelected: () => void;
  onClearSelection: () => void;
  onRestoreAll: () => void;
  /** Shared Styles + Paths selection controls. Falls back to path-only actions when absent. */
  selectionBar?: SelectionBarCallbacks;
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

  const history = createHistoryButtons({
    canUndo: callbacks.canUndo,
    canRedo: callbacks.canRedo,
    onUndo: callbacks.onUndo,
    onRedo: callbacks.onRedo,
  });
  const { undoBtn, redoBtn } = history;

  function render() {
    const savedScrollLeft = list.scrollLeft;
    container.innerHTML = "";
    list.innerHTML = "";

    const mode = callbacks.getMode();
    history.update();

    const styles = callbacks.getStyles();
    const selectionBarCallbacks: SelectionBarCallbacks = callbacks.selectionBar || {
      getStyleCount: () => 0,
      getPathCount: callbacks.getSelectedCount,
      getHiddenCount: () =>
        callbacks.getDeletedCount() + styles.filter((s) => s.visible === false).length,
      onHide: callbacks.onDeleteSelected,
      onKeep: () => {},
      onClear: callbacks.onClearSelection,
      onShowAll: () => {
        callbacks.onHighlightStyle(null);
        styles.forEach((s) => (s.visible = true));
        callbacks.onRestoreAll();
        callbacks.onStyleChange();
        render();
      },
    };

    if (mode === "style") {
      const selectedId = callbacks.getSelectedStyleGroupId() || localSelectedStyleGroupId;

      const stickyControls = el("div", { class: "shared-sticky-controls" }, [
        ...renderSelectionBar(selectionBarCallbacks),
        history.group,
      ]);
      container.appendChild(stickyControls);
      container.appendChild(list);

      const cleanSelectedId = selectedId ? selectedId.split(":::")[0].replace("#", "") : null;
      const selectedStyle = cleanSelectedId
        ? styles.find((s) => s.id.split(":::")[0].replace("#", "") === cleanSelectedId)
        : null;

      if (selectedStyle) {
        const inspector = renderStyleInspector(selectedStyle, selectedId!, callbacks, render);
        if (inspector) list.appendChild(inspector);
      } else {
        list.appendChild(el("span", { class: "styles-empty-hint" }, [selectionHint("styles")]));
      }
    } else {
      // Selection mode
      const selectedCount = callbacks.getSelectedCount();
      const stickyChildren: HTMLElement[] = [...renderSelectionBar(selectionBarCallbacks), history.group];

      const stickyControls = el("div", { class: "shared-sticky-controls" }, stickyChildren);
      container.appendChild(stickyControls);
      container.appendChild(list);

      if (selectedCount > 0) {
        const details = callbacks.getSelectedElementDetails();
        const inspector = el("div", { class: "styles-inspector" });

        if (details.hasText && details.fontSize !== undefined) {
          const stepper = renderStepper(details.fontSize, 4, 144, (val) => {
            callbacks.onUpdateElementFontSize(val);
          }, 1, false, undefined, { prefix: t("Edit.textSizeLabel") });
          inspector.appendChild(el("div", { class: "control-group" }, [
            el("label", {}, [t("Core.fontSize")]),
            stepper
          ]));
        }

        if (details.hasOverride) {
          const resetBtn = el("button", {
            class: "btn-ghost icon-only reset-btn",
            title: t("Import.resetOverrides"),
            "data-label": t("Header.reset"),
            onclick: () => {
              callbacks.onResetElementOverrides();
              render();
            }
          }, [el("span", { class: "material-symbols-rounded" }, ["restart_alt"])]);
          inspector.appendChild(el("div", { class: "control-group" }, [
            el("label", { class: "label-spacer" }, ["\u00A0"]),
            resetBtn
          ]));
        }

        if (inspector.children.length > 0) {
          list.appendChild(inspector);
        } else {
          list.appendChild(
            el("span", { class: "styles-empty-hint" }, [
              tCount("Select.pathsSelected", selectedCount)
            ])
          );
        }
      } else {
        const hintText = selectionHint("paths", { linkedPaths: true });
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

const TAB_META: Record<string, { icon: string; labelKey: string }> = {
  Layout: { icon: "grid_view", labelKey: "Import.stitch" },
};

/** Wizard steps that live behind the single show/hide rail button. */
const VISIBILITY_STEPS: Record<string, AppearanceTab> = {
  Layers: "layers",
  Styles: "styles",
  Paths: "paths",
};
const STEP_FOR_TAB: Record<AppearanceTab, string> = {
  layers: "Layers",
  styles: "Styles",
  paths: "Paths",
};

/** Index of the wizard step for a show/hide tab, or -1. */
export function stepIndexForTab(steps: string[], tab: AppearanceTab): number {
  return steps.indexOf(STEP_FOR_TAB[tab]);
}

/** Rail buttons: Stitch, plus one show/hide button for Layers, Styles and Paths. */
function renderImportTabs(
  steps: string[],
  stepIndex: number,
  onNavigate: (index: number) => void,
  hasLayers: boolean,
): HTMLElement[] {
  const buttons: HTMLElement[] = [];
  let visibilityAdded = false;
  steps.forEach((name, i) => {
    if (VISIBILITY_STEPS[name]) {
      if (visibilityAdded) return;
      visibilityAdded = true;
      const isActive = Boolean(VISIBILITY_STEPS[steps[stepIndex]]);
      buttons.push(el("button", {
        class: `import-step-dot import-rail-tab import-rail-visibility ${isActive ? "active" : ""}`,
        title: t("Import.showHide"),
        "aria-label": t("Import.showHide"),
        "aria-pressed": String(isActive),
        onclick: () => {
          if (isActive) return;
          const target = stepIndexForTab(steps, resolveAppearanceTab(hasLayers));
          onNavigate(target !== -1 ? target : i);
        },
      }, [
        el("span", { class: "material-symbols-rounded import-rail-icon", style: "font-size: 20px;" }, ["visibility"]),
        el("span", {}, [t("Import.showHide")]),
      ]));
      return;
    }
    const tab = TAB_META[name];
    const meta = { icon: tab?.icon ?? "tune", label: tab ? t(tab.labelKey) : name };
    buttons.push(el("button", {
      class: `import-step-dot import-rail-tab ${i === stepIndex ? "active" : ""}`,
      title: meta.label,
      "aria-label": meta.label,
      "aria-pressed": String(i === stepIndex),
      onclick: () => onNavigate(i),
    }, [
      el("span", { class: "material-symbols-rounded import-rail-icon", style: "font-size: 20px;" }, [meta.icon]),
      el("span", {}, [meta.label]),
    ]));
  });
  return buttons;
}

export function renderImportToolbar(
  s: ToolbarState,
  actions: ToolbarActions,
  stepIndex: number,
  outputMode: "svg" | "pdf",
  layerList: HTMLElement,
  lineStyleList: HTMLElement,
  hasLayers: boolean,
  onNavigate: (index: number) => void,
  onImport: () => void,
  pathList?: HTMLElement | { container: HTMLElement; undoBtn?: HTMLElement; redoBtn?: HTMLElement },
  onPrint?: () => void,
  onExit?: () => void,
) {
  const steps = getWizardSteps(outputMode, hasLayers);
  const stepName = steps[stepIndex];

  const globalActions: HTMLElement[] = [];

  const bottomItems: HTMLElement[] = [];


  if (onPrint) {
    bottomItems.push(
      el("button", {
        class: "import-step-dot import-rail-print",
        title: t("Import.printTitle"),
        "aria-label": t("Import.print"),
        onclick: onPrint,
      }, [
        el("span", { class: "material-symbols-rounded import-rail-icon", style: "font-size: 20px;" }, ["print"]),
        el("span", {}, [t("Import.print")]),
      ])
    );
  }

  bottomItems.push(
    el("button", {
      class: "import-step-dot import-rail-import",
      title: t("ImageImport.save"),
      "aria-label": t("ImageImport.save"),
      onclick: onImport,
    }, [
      el("span", { class: "material-symbols-rounded import-rail-icon", style: "font-size: 20px;" }, ["save"]),
      el("span", {}, [t("ImageImport.save")]),
    ])
  );

  if (onExit) {
    bottomItems.push(
      el("button", {
        class: "import-step-dot import-rail-exit",
        title: t("ImageImport.exitTitle"),
        "aria-label": t("ImageImport.exit"),
        onclick: onExit,
      }, [
        el("span", { class: "material-symbols-rounded import-rail-icon", style: "font-size: 20px;" }, ["arrow_back"]),
        el("span", {}, [t("ImageImport.exit")]),
      ])
    );
  }

  let content: HTMLElement[] = [];
  if (stepName === "Layout") {
    content = renderStitchMenu(s, actions);
  } else if (stepName === "Layers") {
    content = [layerList];
  } else if (stepName === "Styles" || stepName === "Paths") {
    const pContainer = (pathList && !(pathList instanceof HTMLElement)) ? (pathList as any).container : pathList;
    content = [pContainer || lineStyleList];
  }

  const scrollContainer = el("div", { class: "toolbar-menu-content" }, content);
  createScrollFade(scrollContainer, "x");
  attachScrollPersistence(scrollContainer, `import-toolbar-${stepName}`, "x");

  // Layers | Styles | Paths stays pinned at the start of the toolbar while the rest scrolls.
  const visibilityTab = VISIBILITY_STEPS[stepName];
  const appearanceTabs = visibilityTab
    ? el("div", { class: "appearance-tabs-slot" }, [
        renderAppearanceTabs(visibilityTab, (tab) => {
          const target = stepIndexForTab(steps, tab);
          if (target !== -1 && target !== stepIndex) onNavigate(target);
        }, { hasLayers }),
      ])
    : null;

  const toolbarElement = el("div", { class: `app-toolbar ${stepName === "Layout" ? "stitch-toolbar" : ""}`.trim() }, [
    el("div", { class: "toolbar-section" }, [...(appearanceTabs ? [appearanceTabs] : []), scrollContainer])
  ]);

  state.headerToolbar = el("div", { class: "rail-toolbar import-wizard-header" }, [
    el("div", { class: "import-rail-actions" }, renderImportTabs(steps, stepIndex, onNavigate, hasLayers)),
    el("div", { class: "import-rail-actions import-rail-bottom" }, bottomItems),
  ]);
  state.headerActions = globalActions;

  return toolbarElement;
}


function renderStitchMenu(s: ToolbarState, actions: ToolbarActions) {
  return [
    el("div", { class: "control-group" }, [
      el("label", {}, [t("StitchMenu.pageRange")]),
      el("input", {
        type: "text",
        value: s.currentPageRange,
        placeholder: t("Import.pageRangePlaceholder"),
        title: t("StitchMenu.pageRangeTooltip"),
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
          ? (t("StitchMenu.columnCount"))
          : (t("StitchMenu.rowCount")),
      ]),
      renderStepper(s.currentLineCount, 1, Math.max(1, s.pageCount), (val) => {
        s.currentLineCount = val;
        actions.updateGridLayout(false);
      }, 1, false, undefined, {
        prefix: s.currentLineDirection === "column" ? "Col" : "Row",
      }),
    ]),
    el("div", { class: "stitch-overlap-wrapper" }, [
      el("div", { class: "control-group overlap-group" }, [
        el("label", {}, [t("Import.overlap")]),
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
            }, stepAmount, false, undefined, { prefix: "Lap" });
          })(),
          renderUnitToggle({
            value: (s.overlapUnit || "pt") as "pt" | "in" | "cm",
            units: [{ value: "pt" }, { value: "in" }, { value: "cm" }],
            onChange: (unit) => {
              s.overlapUnit = unit;
              actions.refreshView();
            },
          })
        ])
      ]),
      el("div", { class: "control-group stitch-icon-group" }, [
        el("label", {}, [t("Import.drag")]),
        el("button", {
          class: `btn-ghost icon-only stitch-drag-btn ${s.isDraggingOverlap ? "active" : ""}`,
          style: "height: 44px; width: 44px; display: grid; place-content: center;",
          title: t("StitchMenu.dragOverlap"),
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
    el("div", { class: "control-group stitch-icon-group" }, [
      el("label", {}, [t("Import.more")]),
      el(
        "button",
        {
          class: `btn-ghost icon-only toggle-advanced ${s.showAdvancedStitch ? "active" : ""}`,
          title: t("StitchMenu.advancedOptions"),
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
            el("label", {}, [t("Import.order")]),
            renderDropdown(
              [
                { value: "column", label: t("StitchMenu.columnCount") },
                { value: "row", label: t("StitchMenu.rowCount") },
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
            el("label", {}, [t("Import.alignment")]),
            renderDropdown(
              [
                { value: "top", label: t("StitchMenu.topAlignment") },
                { value: "bottom", label: t("StitchMenu.bottomAlignment") },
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
            el("label", {}, [t("StitchMenu.horizontal")]),
            (() => {
              const conversion = s.overlapUnit === 'in' ? 72 : s.overlapUnit === 'cm' ? 72 / 2.54 : 1;
              const stepAmount = 1;
              const pageWidthPt = s.pageWidth * (72 / 96);
              return renderStepper(Number((s.currentHorizontalMargin / conversion).toFixed(2)), 0, Number(((pageWidthPt - 1) / conversion).toFixed(2)), (val) => {
                s.currentHorizontalMargin = val * conversion;
                actions.updateGridLayout(false);
              }, stepAmount, false, undefined, { prefix: "H" });
            })()
          ]),
          el("div", { class: "control-group v-margin-group" }, [
            el("label", {}, [t("StitchMenu.vertical")]),
            (() => {
              const conversion = s.overlapUnit === 'in' ? 72 : s.overlapUnit === 'cm' ? 72 / 2.54 : 1;
              const stepAmount = 1;
              const pageHeightPt = s.pageHeight * (72 / 96);
              return renderStepper(Number((s.currentVerticalMargin / conversion).toFixed(2)), 0, Number(((pageHeightPt - 1) / conversion).toFixed(2)), (val) => {
                s.currentVerticalMargin = val * conversion;
                actions.updateGridLayout(false);
              }, stepAmount, false, undefined, { prefix: "V" });
            })()
          ]),
          el("div", { class: "control-group stitch-icon-group" }, [
            el("label", {}, [t("Import.rotate")]),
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
