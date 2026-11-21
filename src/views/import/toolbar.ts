import { t } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { state } from "@/state";
import { defaultOpenMode, peekPendingImportTarget } from "@/lib/navigation";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import { createScrollFade } from "@/components/toolbar/scroll-fade";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import "@/views/import/toolbar.css";
import "@/components/stepper/index.css";
import { fontSizeLimits, renderResetSize, renderStyleInspector, type LineStyle } from "@/components/style-inspector";
import { renderShowButton } from "@/components/show-hide-bar";
import {
  renderAppearanceTabs,
  resolveAppearanceTab,
  type AppearanceTab,
} from "@/components/appearance-tabs";
import { icon, setIcon, type IconName } from "@/lib/icons";

export interface ToolbarActions {
  triggerRender: () => void;
  updateGridLayout: (autoFit?: boolean) => void;
  fitToScreen: () => void;
  refreshView: () => void;
  autoStitch: () => void;
  resetStitch: () => void;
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
      icon(mergeConnected ? "link" : "link_off", { style: "font-size: 16px;" }),
      mergeConnected ? t("Import.linkPagesOn") : t("Import.linkPagesOff"),
    ]);

    const hideBtn = el("button", {
      class: `btn-ghost keep-selected-btn ${selectedCount === 0 ? "disabled" : ""}`,
      disabled: selectedCount === 0,
      title: t("Common.hide"),
      onclick: () => callbacks.onDeleteSelected(),
    }, [selectedCount > 0 ? t("Import.hideCount").replace("{n}", String(selectedCount)) : t("Common.hide")]);

    const selectedGroup = el("div", { class: "control-group selected-actions-group" }, [
      el("label", {}, [selectedCount > 0 ? t("Select.selectedCount").replace("{n}", String(selectedCount)) : t("LayerMenu.selected")]),
      el("div", { class: "selected-btn-group" }, [
        hideBtn,
        ...(selectedCount > 0 ? [
          el("button", {
            class: "btn-ghost keep-selected-btn",
            onclick: () => callbacks.onClearSelection(),
          }, [t("Common.clear")])
        ] : [])
      ]),
    ]);

    const undoBtn = el("button", {
      class: `btn-ghost icon-only ${!canUndo ? "disabled" : ""}`,
      disabled: !canUndo,
      title: t("Common.undo"),
      onclick: () => callbacks.onUndo(),
    }, [icon("undo")]);

    const restoreBtn = el("button", {
      class: `btn-ghost icon-only ${deletedCount === 0 ? "disabled" : ""}`,
      disabled: deletedCount === 0,
      title: t("Common.showAll"),
      onclick: () => callbacks.onRestoreAll(),
    }, [icon("restart_alt")]);

    const stickyChildren: HTMLElement[] = [selectedGroup, mergeBtn, undoBtn, restoreBtn];

    const stickyControls = el("div", { class: "shared-sticky-controls" }, stickyChildren);
    container.appendChild(stickyControls);
    container.appendChild(list);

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

interface SelectionDetailsCallbacks {
  getMode: () => "style" | "path";
  getSelectedCount: () => number;
  getSelectedElementDetails: () => {
    hasText: boolean;
    fontSize?: number;
    hasOverride?: boolean;
  };
  onUpdateElementFontSize: (val: number) => void;
  onResetElementOverrides: () => void;
  getStyles: () => LineStyle[];
  getSelectedStyleGroupId: () => string | null;
  onStyleChange: () => void;
  onLiveUpdateStyle: (styleGroupId: string, isText: boolean, val: number) => void;
}

/**
 * Text size for what's selected: the selected text style in Style mode, or the selected text in
 * Path mode. Null when nothing selected has a size to change.
 */
export function renderSelectionDetails(
  callbacks: SelectionDetailsCallbacks,
  rerender: () => void,
): HTMLElement | null {
  if (callbacks.getMode() === "style") {
    const selectedId = callbacks.getSelectedStyleGroupId();
    if (!selectedId) return null;
    const cleanId = selectedId.split(":::")[0].replace("#", "");
    const selectedStyle = callbacks.getStyles().find((s) => s.id.split(":::")[0].replace("#", "") === cleanId);
    return selectedStyle ? renderStyleInspector(selectedStyle, selectedId, callbacks, rerender) : null;
  }

  if (callbacks.getSelectedCount() === 0) return null;
  const details = callbacks.getSelectedElementDetails();
  const inspector = el("div", { class: "styles-inspector" });

  if (details.hasText && details.fontSize !== undefined) {
    const limits = fontSizeLimits(details.fontSize);
    const stepper = renderStepper(details.fontSize, limits.min, limits.max, (val) => {
      callbacks.onUpdateElementFontSize(val);
    }, 1, false, undefined, { prefix: t("Common.size") });
    inspector.appendChild(el("div", { class: "control-group" }, [
      el("label", {}, [t("Core.fontSize")]),
      stepper
    ]));
  }

  if (details.hasOverride) {
    inspector.appendChild(renderResetSize(t("Core.resetToDefault"), () => {
      callbacks.onResetElementOverrides();
      rerender();
    }));
  }

  return inspector.children.length > 0 ? inspector : null;
}

import { getWizardSteps } from "./wizard-steps";
import { renderHiddenPages } from "./hidden-pages";

const TAB_META: Record<string, { icon: IconName; labelKey: string }> = {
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
  singlePage: boolean,
): HTMLElement[] {
  const buttons: HTMLElement[] = [];
  let visibilityAdded = false;
  steps.forEach((name, i) => {
    // One page has nothing to stitch.
    if (name === "Layout" && singlePage) return;
    if (VISIBILITY_STEPS[name]) {
      if (visibilityAdded) return;
      visibilityAdded = true;
      const isActive = Boolean(VISIBILITY_STEPS[steps[stepIndex]]);
      buttons.push(renderShowButton({
        active: isActive,
        className: "import-rail-tab import-rail-visibility",
        onClick: () => {
          if (isActive) return;
          const target = stepIndexForTab(steps, resolveAppearanceTab(hasLayers));
          onNavigate(target !== -1 ? target : i);
        },
      }));
      return;
    }
    const tab = TAB_META[name];
    const meta = { icon: tab?.icon ?? "tune", label: tab ? t(tab.labelKey) : name };
    buttons.push(el("button", {
      class: `btn-ghost has-popover import-rail-tab ${i === stepIndex ? "active" : ""}`.trim(),
      title: meta.label,
      "aria-label": meta.label,
      "data-label": meta.label,
      "aria-pressed": String(i === stepIndex),
      onclick: () => onNavigate(i),
    }, [icon(meta.icon)]));
  });
  return buttons;
}

export function renderImportToolbar(
  s: ToolbarState,
  actions: ToolbarActions,
  stepIndex: number,
  layerList: HTMLElement,
  showHideBar: HTMLElement,
  hasLayers: boolean,
  onNavigate: (index: number) => void,
  onDone: () => void,
  onPrint?: () => void,
  singlePage = false,
) {
  const steps = getWizardSteps(hasLayers);
  const stepName = steps[stepIndex];

  const globalActions: HTMLElement[] = [];

  const prepGroup = el("div", { class: "toolbar-group" }, renderImportTabs(steps, stepIndex, onNavigate, hasLayers, singlePage));

  const printGroup = onPrint
    ? el("div", { class: "toolbar-group" }, [
        el("button", {
          class: "btn-ghost import-rail-print",
          title: t("Import.printTitle"),
          "aria-label": t("Common.print"),
          "data-label": t("Common.print"),
          onclick: onPrint,
        }, [icon("print")]),
      ])
    : null;

  const doneTarget = peekPendingImportTarget() ?? defaultOpenMode(state.currentFileName);
  const doneTitle = t(doneTarget === "edit" ? "Import.doneEdit" : "Import.doneProject");
  const doneGroup = el("div", { class: "toolbar-group" }, [
    el("button", {
      class: "btn-ghost import-rail-done",
      title: doneTitle,
      "aria-label": doneTitle,
      "data-label": t("Common.done"),
      onclick: onDone,
    }, [icon("check")]),
  ]);

  let content: HTMLElement[] = [];
  if (stepName === "Layout") {
    content = renderStitchMenu(s, actions);
  } else if (stepName === "Layers") {
    content = [layerList];
  } else if (stepName === "Styles" || stepName === "Paths") {
    // The same show/hide bar as the project view, with its own Layers button and Path | Style.
    content = [showHideBar];
  }

  const scrollContainer = el("div", { class: "toolbar-menu-content" }, content);
  createScrollFade(scrollContainer, "x");
  attachScrollPersistence(scrollContainer, `import-toolbar-${stepName}`, "x");

  // On Layers, Layers | Styles | Paths stays pinned at the start of the toolbar while the rest
  // scrolls, like the project view's layers toolbar.
  const appearanceTabs = stepName === "Layers"
    ? el("div", { class: "appearance-tabs-slot" }, [
        renderAppearanceTabs("layers", (tab) => {
          const target = stepIndexForTab(steps, tab);
          if (target !== -1 && target !== stepIndex) onNavigate(target);
        }, { hasLayers }),
      ])
    : null;

  const toolbarElement = el("div", { class: `app-toolbar ${stepName === "Layout" ? "stitch-toolbar" : ""}`.trim() }, [
    el("div", { class: "toolbar-section" }, [...(appearanceTabs ? [appearanceTabs] : []), scrollContainer])
  ]);

  state.headerToolbar = el("div", { class: "rail-toolbar" }, [
    prepGroup,
    ...(printGroup ? [printGroup] : []),
    doneGroup,
  ]);
  state.headerActions = globalActions;

  return toolbarElement;
}


function renderStitchMenu(s: ToolbarState, actions: ToolbarActions) {
  const hiddenPages = renderHiddenPages(actions);
  return [
    // Nothing to work out for a single page.
    ...(s.pageCount > 1
      ? [
          el("div", { class: "control-group stitch-icon-group" }, [
            el("label", {}, [t("StitchMenu.auto")]),
            el("button", {
              class: "btn-ghost icon-only auto-stitch-btn",
              title: t("StitchMenu.autoTooltip"),
              onclick: () => actions.autoStitch(),
            }, [icon("auto_fix_high")]),
          ]),
        ]
      : []),
    el("div", { class: "control-group stitch-icon-group" }, [
      el("label", {}, [t("Common.reset")]),
      el("button", {
        class: "btn-ghost icon-only stitch-reset-btn",
        title: t("Common.reset"),
        "aria-label": t("Common.reset"),
        onclick: () => actions.resetStitch(),
      }, [icon("restart_alt")]),
    ]),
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
        // The unused pages follow the range once it's been typed.
        onchange: () => actions.refreshView(),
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
      }),
    ]),
    el("div", { class: "stitch-overlap-wrapper" }, [
      el("div", { class: "control-group overlap-group" }, [
        el("label", {}, [t("Common.overlap")]),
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
          // The unit for Overlap, Horizontal and Vertical.
          renderDropdown(
            [
              { value: "pt", label: "pt", title: t("Core.unitPt") },
              { value: "in", label: "in", title: t("Core.unitIn") },
              { value: "cm", label: "cm", title: t("Core.unitCm") },
            ],
            s.overlapUnit || "pt",
            (unit) => {
              s.overlapUnit = unit as ToolbarState["overlapUnit"];
              actions.refreshView();
            },
          ),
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
            const dragIcon = btn.querySelector(".icon");
            if (dragIcon) setIcon(dragIcon, s.isDraggingOverlap ? "pan_tool_alt" : "open_with");
            actions.updateGridLayout(false);
          },
        }, [
          icon(s.isDraggingOverlap ? "pan_tool_alt" : "open_with")
        ]),
      ]),
    ]),
    el("div", { class: "control-group stitch-icon-group" }, [
      el("label", {}, [t("Common.more")]),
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
        [icon("tune")],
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
              }, stepAmount);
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
              }, stepAmount);
            })()
          ]),
          el("div", { class: "control-group stitch-icon-group" }, [
            el("label", {}, [t("Common.rotate")]),
            el("button", {
              class: "btn-ghost icon-only",
              title: t("Common.rotate"),
              onclick: () => {
                s.pageRotation = ((s.pageRotation || 0) + 90) % 360;
                actions.triggerRender();
              }
            }, [
              icon("rotate_right")
            ])
          ]),
        ])
      : el("span", {}, []),
    ...(hiddenPages ? [hiddenPages] : []),
  ];
}
