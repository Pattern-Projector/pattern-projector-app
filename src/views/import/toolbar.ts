import { t } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { state } from "@/state";
import { defaultOpenMode, peekPendingImportTarget } from "@/lib/navigation";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import { renderButton } from "@/components/button";
import { renderInput } from "@/components/input";
import { renderToolbarGroup } from "@/components/toolbar";
import { createScrollFade } from "@/components/toolbar/scroll-fade";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import "@/views/import/toolbar.css";
import "@/components/stepper/index.css";
import { renderShowButton } from "@/components/show-hide-bar";
import {
  renderAppearanceTabs,
  resolveAppearanceTab,
  type AppearanceTab,
} from "@/components/appearance-tabs";
import { setIcon, type IconName } from "@/lib/icons";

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
}

/** The import view's tabs, in order. Layers is only there when the file has some. */
export type ImportTab = "Layout" | "Layers" | "Styles" | "Paths";

export function getImportTabs(hasLayers: boolean): ImportTab[] {
  return hasLayers
    ? ["Layout", "Layers", "Styles", "Paths"]
    : ["Layout", "Styles", "Paths"];
}

const RAIL_BUTTONS: Record<string, { icon: IconName; labelKey: string }> = {
  Layout: { icon: "grid_view", labelKey: "Import.stitch" },
};

/** The tabs that live behind the single show/hide rail button. */
const VISIBILITY_TABS: Record<string, AppearanceTab> = {
  Layers: "layers",
  Styles: "styles",
  Paths: "paths",
};
const TAB_NAME: Record<AppearanceTab, ImportTab> = {
  layers: "Layers",
  styles: "Styles",
  paths: "Paths",
};

/** Where a show/hide tab is among the import tabs, or -1. */
export function tabIndexFor(tabs: ImportTab[], tab: AppearanceTab): number {
  return tabs.indexOf(TAB_NAME[tab]);
}

/** Rail buttons: Stitch, plus one show/hide button for Layers, Styles and Paths (omitted for 1-page PDFs). */
function renderImportTabs(
  tabs: ImportTab[],
  tabIndex: number,
  onNavigate: (index: number) => void,
  hasLayers: boolean,
  singlePage: boolean,
): HTMLElement[] {
  if (singlePage) return [];
  const buttons: HTMLElement[] = [];
  let visibilityAdded = false;
  tabs.forEach((name, i) => {
    if (VISIBILITY_TABS[name]) {
      if (visibilityAdded) return;
      visibilityAdded = true;
      const isActive = Boolean(VISIBILITY_TABS[tabs[tabIndex]]);
      buttons.push(renderShowButton({
        active: isActive,
        className: "import-rail-tab import-rail-visibility",
        label: t("Import.sizesLayers"),
        onClick: () => {
          if (isActive) return;
          const target = tabIndexFor(tabs, resolveAppearanceTab(hasLayers));
          onNavigate(target !== -1 ? target : i);
        },
      }));
      return;
    }
    const tab = RAIL_BUTTONS[name];
    const meta = { icon: tab?.icon ?? "tune", label: tab ? t(tab.labelKey) : name };
    buttons.push(renderButton({
      variant: "ghost",
      className: "has-popover import-rail-tab",
      icon: meta.icon,
      title: meta.label,
      ariaLabel: meta.label,
      label: meta.label,
      active: i === tabIndex,
      onclick: () => onNavigate(i),
    }));
  });
  return buttons;
}

export function renderImportToolbar(
  s: ToolbarState,
  actions: ToolbarActions,
  tabIndex: number,
  layerList: HTMLElement,
  showHideBar: HTMLElement,
  hasLayers: boolean,
  onNavigate: (index: number) => void,
  onDone: () => void,
  onPrint?: () => void,
  singlePage = false,
) {
  const tabs = getImportTabs(hasLayers);
  const tabName = tabs[tabIndex];

  const globalActions: HTMLElement[] = [];

  const tabButtons = renderImportTabs(tabs, tabIndex, onNavigate, hasLayers, singlePage);
  const prepGroup = tabButtons.length > 0 ? renderToolbarGroup(tabButtons) : null;

  const printGroup = onPrint
    ? renderToolbarGroup([
        renderButton({
          variant: "ghost",
          className: "import-rail-print",
          icon: "print",
          title: t("Import.printTitle"),
          ariaLabel: t("Common.print"),
          label: t("Common.print"),
          onclick: onPrint,
        }),
      ])
    : null;

  const doneTarget = peekPendingImportTarget() ?? defaultOpenMode(state.currentFileName);
  const doneTitle = t(doneTarget === "edit" ? "Import.doneEdit" : "Import.doneProject");
  const doneGroup = renderToolbarGroup([
    renderButton({
      variant: "done",
      className: "import-rail-done",
      icon: "check",
      title: doneTitle,
      ariaLabel: doneTitle,
      label: t("Import.title"),
      onclick: onDone,
    }),
  ]);

  let content: HTMLElement[] = [];
  if (tabName === "Layout") {
    content = renderStitchMenu(s, actions);
  } else if (tabName === "Layers") {
    content = [layerList];
  } else if (tabName === "Styles" || tabName === "Paths") {
    // What to do with what's selected on the pattern.
    content = [showHideBar];
  }

  const scrollContainer = el("div", { class: "toolbar-menu-content" }, content);
  // Layers, Styles and Paths have no fade at the edge; Layout scrolls with one.
  if (tabName === "Layout") createScrollFade(scrollContainer, "x");
  attachScrollPersistence(scrollContainer, `import-toolbar-${tabName}`, "x");

  // On Layers, Styles and Paths, Layers | Styles | Paths stays pinned at the start of the toolbar
  // while the rest scrolls, like the project view's layers toolbar.
  const shownTab = VISIBILITY_TABS[tabName];
  const appearanceTabs = shownTab
    ? el("div", { class: "appearance-tabs-slot" }, [
        renderAppearanceTabs(shownTab, (tab) => {
          const target = tabIndexFor(tabs, tab);
          if (target !== -1 && target !== tabIndex) onNavigate(target);
        }, { hasLayers }),
      ])
    : null;

  const toolbarElement = el("div", { class: `app-toolbar ${tabName === "Layout" ? "stitch-toolbar" : ""}`.trim() }, [
    el("div", { class: "toolbar-section" }, [...(appearanceTabs ? [appearanceTabs] : []), scrollContainer])
  ]);

  state.headerToolbar = el("div", { class: "rail-toolbar" }, [
    ...(prepGroup ? [prepGroup] : []),
    ...(printGroup ? [printGroup] : []),
    doneGroup,
  ]);
  state.headerActions = globalActions;

  return toolbarElement;
}


function renderStitchMenu(s: ToolbarState, actions: ToolbarActions) {
  return [
    // Nothing to work out for a single page.
    ...(s.pageCount > 1
      ? [
          el("div", { class: "control-group stitch-icon-group" }, [
            el("label", {}, [t("StitchMenu.auto")]),
            renderButton({
              variant: "ghost",
              iconOnly: true,
              className: "auto-stitch-btn",
              icon: "auto_fix_high",
              title: t("StitchMenu.autoTooltip"),
              onclick: () => actions.autoStitch(),
            }),
          ]),
        ]
      : []),
    el("div", { class: "control-group stitch-icon-group" }, [
      el("label", {}, [t("Common.reset")]),
      renderButton({
        variant: "ghost",
        iconOnly: true,
        className: "stitch-reset-btn",
        icon: "undo",
        title: t("Common.reset"),
        ariaLabel: t("Common.reset"),
        onclick: () => actions.resetStitch(),
      }),
    ]),
    el("div", { class: "control-group" }, [
      el("label", {}, [t("StitchMenu.pageRange")]),
      renderInput({
        type: "text",
        value: s.currentPageRange,
        placeholder: t("Import.pageRangePlaceholder"),
        title: t("StitchMenu.pageRangeTooltip"),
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
        (() => {
          const btn = renderButton({
            variant: "ghost",
            iconOnly: true,
            className: "stitch-drag-btn",
            icon: s.isDraggingOverlap ? "pan_tool_alt" : "open_with",
            title: t("StitchMenu.dragOverlap"),
            active: s.isDraggingOverlap,
            onclick: (e: MouseEvent) => {
              s.isDraggingOverlap = !s.isDraggingOverlap;
              const target = e.currentTarget as HTMLElement;
              target.classList.toggle("active", s.isDraggingOverlap);
              const dragIcon = target.querySelector(".icon");
              if (dragIcon) setIcon(dragIcon, s.isDraggingOverlap ? "pan_tool_alt" : "open_with");
              actions.updateGridLayout(false);
            },
          });
          btn.style.cssText = "height: 44px; width: 44px; display: grid; place-content: center;";
          return btn;
        })(),
      ]),
    ]),
    el("div", { class: "control-group stitch-icon-group" }, [
      el("label", {}, [t("Common.more")]),
      renderButton({
        variant: "ghost",
        iconOnly: true,
        className: "toggle-advanced",
        icon: "tune",
        title: t("Common.options"),
        active: s.showAdvancedStitch,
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
      }),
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
            renderButton({
              variant: "ghost",
              iconOnly: true,
              icon: "rotate_right",
              title: t("Common.rotate"),
              onclick: () => {
                s.pageRotation = ((s.pageRotation || 0) + 90) % 360;
                actions.triggerRender();
              },
            }),
          ]),
        ])
      : el("span", {}, []),
  ];
}
