/**
 * The edit view's own panel, in a drawer from the right (like the menu, from the left): the
 * pattern's pieces, the history, and downloading the edited pattern. The canvas stays usable
 * while it's open.
 */
import { el, showToast } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { state } from "@/state";
import { formatPatternName } from "@/views/load";
import { confirm } from "@/components/modal";
import { showExportModal } from "@/components/export-modal";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import {
  findPiecesState,
  openFindPiecesWizard,
  renderFindPiecesDiscoveryBanner,
  renderFindPiecesWizard,
} from "@/views/edit/find-pieces";
import { renderStepper } from "@/components/stepper";
import { warningIcon } from "@/components/icons";
import { renderSegmentedControl } from "@/components/segmented-control";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { withShortcut } from "@/lib/shortcuts";
import "@/components/stepper/index.css";
import { icon, type IconName } from "@/lib/icons";

type DrawerSectionId = "pieces" | "alterations" | "fabric" | "history" | "download";

const DEFAULT_COLLAPSED_SECTIONS: Record<DrawerSectionId, boolean> = {
  pieces: false,
  alterations: true,
  fabric: true,
  history: true,
  download: true,
};

export function getPatternDrawerStorageKey(patternId?: string): string {
  const name = patternId || state.currentFileName || (state.fileData as File)?.name || "default";
  return `edit-drawer-collapsed:${name}`;
}

export function getPatternDrawerOpenStorageKey(patternId?: string): string {
  const name = patternId || state.currentFileName || (state.fileData as File)?.name || "default";
  return `edit-drawer-open:${name}`;
}

export function loadPatternDrawerOpen(patternId?: string): boolean {
  const key = getPatternDrawerOpenStorageKey(patternId);
  try {
    const val = localStorage.getItem(key);
    if (val !== null) {
      return val === "true";
    }
  } catch {}
  // First time visiting edit view: open by default
  return true;
}

export function savePatternDrawerOpen(open: boolean, patternId?: string): void {
  const key = getPatternDrawerOpenStorageKey(patternId);
  try {
    localStorage.setItem(key, String(open));
  } catch {}
}

export function loadCollapsedSections(patternId?: string): Record<DrawerSectionId, boolean> {
  const defaults = { ...DEFAULT_COLLAPSED_SECTIONS };
  const key = getPatternDrawerStorageKey(patternId);
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...defaults, ...parsed };
    }
  } catch {}

  if (Engine.settings?.drawerCollapsedSections) {
    return { ...defaults, ...Engine.settings.drawerCollapsedSections };
  }

  return defaults;
}

function saveCollapsedSections(sections: Record<DrawerSectionId, boolean>, patternId?: string): void {
  const key = getPatternDrawerStorageKey(patternId);
  try {
    localStorage.setItem(key, JSON.stringify(sections));
  } catch {}

  if (Engine.settings) {
    Engine.settings.drawerCollapsedSections = { ...sections };
    Engine.saveSettings();
  }
}

export function getPatternDrawerScrollKey(patternId?: string): string {
  const name = patternId || state.currentFileName || (state.fileData as File)?.name || "default";
  return `edit-drawer-scroll:${name}`;
}

export interface DrawerActions {
  close: () => void;
  /** Redraws the drawer, rail and toolbar. */
  refresh: () => void;
  refreshCanvas: () => void;
  undo?: () => void;
  redo?: () => void;
  /** Laying the pieces out on the fabric is a tool on the canvas. */
  layOut?: () => void;
  selectPenTool?: () => void;
}

function renderCollapsibleSection(
  id: DrawerSectionId,
  titleText: string,
  bodyElements: (HTMLElement | Node)[],
  isCollapsed: boolean,
  onToggle: (id: DrawerSectionId, sectionEl: HTMLElement, toggleBtn: HTMLElement) => void,
  extraActions: HTMLElement[] = [],
): HTMLElement {
  const chevron = icon("expand_more", { class: "edit-drawer-section-chevron" });
  const toggleBtn = el(
    "button",
    {
      class: "edit-drawer-section-toggle",
      type: "button",
      "aria-expanded": String(!isCollapsed),
      title: isCollapsed ? t("Edit.expandSection") : t("Edit.collapseSection"),
      onclick: () => onToggle(id, sectionEl, toggleBtn),
    },
    [chevron, el("span", { class: "edit-drawer-section-heading menu-section-title" }, [titleText])],
  );

  const header = el("div", { class: "edit-drawer-section-title edit-drawer-section-header" }, [
    toggleBtn,
    ...(extraActions.length ? [el("div", { class: "edit-drawer-section-actions" }, extraActions)] : []),
  ]);

  const body = el("div", { class: "edit-drawer-section-body" }, bodyElements);

  const sectionEl: HTMLElement = el(
    "div",
    {
      class: `edit-drawer-section edit-drawer-section-${id} ${isCollapsed ? "is-collapsed" : ""}`.trim(),
      "data-section": id,
    },
    [header, body],
  );

  return sectionEl;
}


function smallButton(iconName: IconName, title: string, onclick: (e: Event) => void, extraClass = "", disabled = false) {
  return el("button", {
    type: "button",
    class: `btn-ghost icon-only edit-row-btn ${extraClass} ${disabled ? "disabled" : ""}`.trim(),
    title,
    disabled,
    onclick: (e: Event) => {
      e.stopPropagation();
      if (!disabled) onclick(e);
    },
  }, [icon(iconName)]);
}

function pieceLayers(): paper.Layer[] {
  return Engine.getLayoutPieces();
}

/** How long a press on a piece's show/hide button is held to show only that piece. */
const SHOW_ONLY_HOLD_MS = 500;

/**
 * A piece's show/hide button. Holding it while the piece and others are showing hides the others,
 * so only this piece shows.
 */
function visibilityButton(layer: paper.Layer, visible: boolean, actions: DrawerActions): HTMLElement {
  const othersShowing = pieceLayers().some((l) => l !== layer && Engine.isLayerVisible(l));
  const canShowOnly = visible && othersShowing;
  // Set once the hold has shown only this piece, so the click that ends it doesn't hide it.
  let held = false;
  const btn = smallButton(
    visible ? "visibility" : "visibility_off",
    canShowOnly ? t("Edit.hidePieceOrShowOnly") : visible ? t("Edit.hidePiece") : t("Edit.showPiece"),
    () => {
      if (held) return;
      Engine.setLayerVisible(layer, !visible);
      actions.refresh();
      actions.refreshCanvas();
    },
  );
  if (!canShowOnly) return btn;

  let timer: number | null = null;
  let start = { x: 0, y: 0 };
  const cancel = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
  };
  // The drawer is redrawn once the press is over, so the click still lands on this button.
  const finish = () => {
    cancel();
    if (held) window.setTimeout(() => actions.refresh(), 0);
  };
  btn.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    held = false;
    start = { x: e.clientX, y: e.clientY };
    cancel();
    timer = window.setTimeout(() => {
      timer = null;
      held = true;
      Engine.setLayersVisible(pieceLayers().filter((l) => l !== layer && Engine.isLayerVisible(l)), false);
      actions.refreshCanvas();
      navigator.vibrate?.(10);
    }, SHOW_ONLY_HOLD_MS);
  });
  btn.addEventListener("pointermove", (e) => {
    if (timer !== null && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
  });
  btn.addEventListener("pointerup", finish);
  btn.addEventListener("pointercancel", finish);
  btn.addEventListener("pointerleave", finish);
  // A long touch would otherwise open the browser's menu.
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
  return btn;
}

/** Pieces: each piece (a layer of the pattern) to pick, show or hide, rename and delete. */
function renderPieces(
  actions: DrawerActions,
  isCollapsed: boolean,
  onToggle: (id: DrawerSectionId, sectionEl: HTMLElement, toggleBtn: HTMLElement) => void,
): HTMLElement {
  const fileInput = el("input", { type: "file", accept: ".svg,image/svg+xml", style: "display: none" }) as HTMLInputElement;
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    try {
      await importSvgAsPiece(file);
      actions.refresh();
      actions.refreshCanvas();
    } catch (err) {
      console.error("Couldn't add the SVG", err);
    }
  };

  const addPiece = () => {
    if (!Engine.paperScope?.project) return;
    Engine.pushHistory(t("Edit.historyAddPiece"));
    const existing = pieceLayers().map((l) => l.name || "");
    const layer = new Engine.paperScope.Layer();
    let nextNum = 1;
    while (existing.includes(`${t("Edit.piece")} ${nextNum}`)) {
      nextNum++;
    }
    layer.name = `${t("Edit.piece")} ${nextNum}`;
    layer.activate();
    Engine.settings.activeLayerName = layer.name;
    Engine.saveSettings();
    actions.refresh();
  };

  const layers = [...pieceLayers()].reverse(); // the top one first
  const active = Engine.getActiveLayer();
  const rows = layers.map((layer, i) => {
    const isActive = layer === active;
    const visible = Engine.isLayerVisible(layer);
    let rawName = layer.name;
    if (rawName && /^layer\s*(\d+)$/i.test(rawName)) {
      rawName = rawName.replace(/^layer\s*(\d+)$/i, (_m, num) => `${t("Edit.piece")} ${num}`);
      layer.name = rawName;
    }
    const name = rawName || `${t("Edit.piece")} ${layers.length - i}`;
    const nameEl = el("span", { class: "edit-piece-name" }, [name]);

    const rename = () => {
      const input = el("input", { type: "text", class: "edit-piece-rename", value: name, "aria-label": t("Edit.rename") }) as HTMLInputElement;
      let done = false;
      const commit = (keep: boolean) => {
        if (done) return;
        done = true;
        // (A name that's only a number: paper.js won't take it.)
        const next = Engine.paperSafeName(input.value.trim());
        if (keep && next && next !== layer.name) {
          Engine.pushHistory(t("Edit.historyRename"));
          const old = layer.name;
          layer.name = next;
          if (layer === Engine.getActiveLayer()) Engine.settings.activeLayerName = next;
          if (Engine.settings.hiddenLayerNames) {
            Engine.settings.hiddenLayerNames = Engine.settings.hiddenLayerNames.map((n) => (n === old ? next : n));
          }
          Engine.saveSettings();
        }
        actions.refresh();
      };
      input.onblur = () => commit(true);
      input.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit(true);
        else if (e.key === "Escape") commit(false);
      };
      input.onclick = (e) => e.stopPropagation();
      nameEl.replaceWith(input);
      input.focus();
      input.select();
    };
    // Double-click, or press and hold on a touch screen, to rename.
    nameEl.ondblclick = (e) => {
      e.stopPropagation();
      rename();
    };
    let holdTimer: number | null = null;
    nameEl.onpointerdown = (e) => {
      if (e.pointerType !== "mouse") holdTimer = window.setTimeout(rename, 500);
    };
    nameEl.onpointerup = nameEl.onpointercancel = nameEl.onpointerleave = () => {
      if (holdTimer !== null) clearTimeout(holdTimer);
      holdTimer = null;
    };

    return el("div", {
      class: `menu-item edit-piece ${isActive ? "active" : ""} ${visible ? "" : "is-hidden"}`.trim(),
      role: "button",
      tabindex: "0",
      title: isActive ? t("Edit.activePiece") : t("Edit.pickPiece"),
      "aria-pressed": String(isActive),
      onclick: () => {
        if (layer === Engine.getActiveLayer()) return;
        layer.activate();
        Engine.settings.activeLayerName = layer.name;
        Engine.saveSettings();
        actions.refresh();
        actions.refreshCanvas();
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          (e.currentTarget as HTMLElement).click();
        } else if (e.key === "F2") {
          rename();
        }
      },
    }, [
      nameEl,
      visibilityButton(layer, visible, actions),
      smallButton("delete", t("Edit.deletePiece"), async () => {
        if (!(await confirm(t("Edit.confirmDeletePiece").replace("{name}", name)))) return;
        Engine.pushHistory(t("Edit.historyDeletePiece"));
        layer.remove();
        if (Engine.settings.activeLayerName === name) Engine.settings.activeLayerName = pieceLayers()[0]?.name;
        // Its copies on the layout go too.
        if (Engine.settings.activeTool === "layout") Engine.syncLayoutCopies();
        Engine.saveSettings();
        actions.refresh();
        actions.refreshCanvas();
      }, "danger"),
    ]);
  });

  const allLayers = pieceLayers();
  const allVisible = allLayers.length > 0 && allLayers.every((l) => Engine.isLayerVisible(l));
  const toggleAllPieces = () => {
    const targetVisible = !allVisible;
    Engine.setLayersVisible(allLayers, targetVisible);
    actions.refresh();
    actions.refreshCanvas();
  };

  const bannerOrWizard = findPiecesState.active
    ? renderFindPiecesWizard(actions)
    : renderFindPiecesDiscoveryBanner(actions, actions.selectPenTool);

  return renderCollapsibleSection(
    "pieces",
    t("Edit.pieces"),
    [
      ...(bannerOrWizard ? [bannerOrWizard] : []),
      el("div", { class: "edit-pieces" }, rows.length ? rows : [el("p", { class: "edit-drawer-empty" }, [t("Edit.noPieces")])]),
      fileInput,
    ],
    isCollapsed,
    onToggle,
    [
      ...(allLayers.length > 0
        ? [
            smallButton(
              allVisible ? "visibility" : "visibility_off",
              allVisible ? t("Edit.hideAllPieces") : t("Edit.showAllPieces"),
              toggleAllPieces,
            ),
          ]
        : []),
      smallButton("content_cut", t("Edit.findPiecesTitle"), () => openFindPiecesWizard(actions)),
      smallButton("add", t("Edit.addPiece"), addPiece),
      smallButton("upload_file", t("Edit.importSvg"), () => fileInput.click()),
    ],
  );
}

/** History: every change, newest first; pick one to go back (or forward) to it. */
function renderHistory(
  actions: DrawerActions,
  isCollapsed: boolean,
  onToggle: (id: DrawerSectionId, sectionEl: HTMLElement, toggleBtn: HTMLElement) => void,
): HTMLElement {
  const entries = Engine.getHistoryList().slice().reverse();
  const canUndo = Engine.canUndo();
  const canRedo = Engine.canRedo();
  const onUndo = () => {
    if (actions.undo) {
      actions.undo();
    } else if (Engine.undo()) {
      actions.refresh();
      actions.refreshCanvas();
    }
  };
  const onRedo = () => {
    if (actions.redo) {
      actions.redo();
    } else if (Engine.redo()) {
      actions.refresh();
      actions.refreshCanvas();
    }
  };

  return renderCollapsibleSection(
    "history",
    t("Edit.history"),
    [
      el("div", { class: "edit-history" }, entries.map((entry) =>
        el("button", {
          type: "button",
          class: `menu-item edit-history-item ${entry.isCurrent ? "active" : ""}`.trim(),
          "aria-current": entry.isCurrent ? "step" : undefined,
          onclick: () => {
            if (Engine.goToHistoryIndex(entry.index)) {
              actions.refresh();
              actions.refreshCanvas();
            }
          },
        }, [icon(entry.isCurrent ? "check" : "history"), entry.label]),
      )),
    ],
    isCollapsed,
    onToggle,
    [
      smallButton("undo", withShortcut(t("Edit.undo"), "undo"), onUndo, "btn-edit-undo", !canUndo),
      smallButton("redo", withShortcut(t("Edit.redo"), "redo"), onRedo, "btn-edit-redo", !canRedo),
    ],
  );
}

/**
 * Laying the pieces out (from the Fabric section): Lay out the pieces, and while laying out, Fit
 * on fabric, Done, and how much fabric is used and left, or which pieces don't fit.
 */
function renderLayOut(actions: DrawerActions): HTMLElement[] {
  if (Engine.settings.activeTool !== "layout") {
    return [
      el("button", { type: "button", class: "menu-item edit-lay-out", onclick: () => actions.layOut?.() }, [
        icon("auto_awesome_mosaic"),
        t("Edit.layOut"),
      ]),
    ];
  }
  const fit = () => {
    Engine.pushHistory(t("Edit.historyLayout"));
    const res = Engine.autofitPieces();
    Engine.saveSettings();
    actions.refresh();
    actions.refreshCanvas();
    const notOnFold = res.notOnFoldNames?.length ? ` ${t("Edit.autofitNotOnFold").replace("{names}", res.notOnFoldNames.join(", "))}` : "";
    const done = res.unplacedNames.length > 0
      ? t("Edit.autofitPartial").replace("{n}", String(res.placedCount)).replace("{names}", res.unplacedNames.join(", "))
      : t(res.placedCount === 1 ? "Edit.autofitDoneOne" : "Edit.autofitDone").replace("{n}", String(res.placedCount)).replace("{length}", `${(res.usedLengthPx / (Engine.getFabricArea()?.ppi ?? 96)).toFixed(1)} ${Engine.settings.fabricDimensions.unit}`);
    showToast(done + notOnFold);
  };
  const summary = Engine.getLayoutSummary();
  const unit = Engine.settings.fabricDimensions.unit === "cm" ? "cm" : "in";
  return [
    el("div", { class: "edit-lay-out-actions" }, [
      el("button", { type: "button", class: "btn-primary edit-autofit", title: t("Edit.autofitTitle"), onclick: fit }, [
        icon("auto_awesome_mosaic"),
        t("Edit.autofit"),
      ]),
      el("button", { type: "button", class: "btn-ghost edit-lay-out", onclick: () => actions.layOut?.() }, [t("Edit.done")]),
    ]),
    ...(summary
      ? [
          el("p", { class: "edit-drawer-note edit-fabric-used" }, [
            t("Edit.fabricUsed").replace("{used}", `${summary.usedLength} ${unit}`).replace("{left}", `${summary.leftLength} ${unit}`),
          ]),
          ...(summary.offNames.length > 0
            ? [el("p", { class: "edit-drawer-note edit-fabric-warn", role: "alert" }, [
                warningIcon(),
                tCount("Edit.notOnFabric", summary.offNames.length).replace("{names}", summary.offNames.join(", ")),
              ])]
            : []),
        ]
      : []),
  ];
}

/**
 * Fabric: its size (none: no fabric shown), which way the grain runs and whether it has a nap,
 * and laying the pieces out on it.
 */
function renderFabric(
  actions: DrawerActions,
  isCollapsed: boolean,
  onToggle: (id: DrawerSectionId, sectionEl: HTMLElement, toggleBtn: HTMLElement) => void,
): HTMLElement {
  const fab = Engine.settings.fabricDimensions;
  const unit: "in" | "cm" = fab.unit === "cm" ? "cm" : "in";
  const change = (fn: () => void) => {
    Engine.pushHistory(t("Edit.historyFabric"));
    fn();
    Engine.saveSettings();
    actions.refresh();
    actions.refreshCanvas();
  };
  const toggleUnit = () =>
    change(() => {
      const next = unit === "in" ? "cm" : "in";
      const factor = next === "cm" ? 2.54 : 1 / 2.54;
      fab.width = Math.round(fab.width * factor * 10) / 10;
      fab.length = Math.round(fab.length * factor * 10) / 10;
      if (fab.gap !== undefined) fab.gap = Math.round(fab.gap * factor * 100) / 100;
      fab.unit = next;
    });
  // As the drawer shows it: with a size of 0, there's no fabric.
  const hasFabric = fab.width > 0 && fab.length > 0;
  // While a size is typed, only the canvas follows, so the field (and its focus) stays. The
  // drawer is redrawn only when the fabric appears or goes, which changes what's below.
  const SIZE_FIELDS = {
    width: { labelKey: "Edit.fabricWidthLabel", ariaKey: "Edit.fabricWidth", step: unit === "cm" ? 5 : 1 },
    length: { labelKey: "Edit.fabricLengthLabel", ariaKey: "Edit.fabricLength", step: unit === "cm" ? 5 : 1 },
    gap: { labelKey: "Edit.fabricGapLabel", ariaKey: "Edit.fabricGapLabel", step: unit === "cm" ? 0.25 : 0.125 },
  } as const;
  const size = (which: keyof typeof SIZE_FIELDS) => {
    const field = SIZE_FIELDS[which];
    const value = which === "gap" ? (fab.gap ?? (unit === "cm" ? 0.6 : 0.25)) : fab[which] || 0;
    const stepper = renderStepper(value, 0, null, (val, typing) => {
      if (!typing) Engine.pushHistory(t("Edit.historyFabric"));
      fab[which] = val;
      Engine.saveSettings();
      actions.refreshCanvas();
      if (!typing && hasFabric !== (fab.width > 0 && fab.length > 0)) actions.refresh();
    }, field.step, false, undefined, { unit, onToggleUnit: toggleUnit });
    stepper.querySelector("input")?.setAttribute("aria-label", t(field.ariaKey));
    return el("div", { class: "edit-drawer-field" }, [el("label", {}, [t(field.labelKey)]), stepper]);
  };
  return renderCollapsibleSection(
    "fabric",
    t("Edit.fabric"),
    [
      el("div", { class: "edit-drawer-fields" }, [size("width"), size("length")]),
      ...(hasFabric
        ? [
            el("div", { class: "edit-drawer-field" }, [
              el("label", {}, [t("Edit.crossGrain")]),
              renderSegmentedControl<"width" | "length">({
                options: [
                  { value: "width", label: t("Edit.crossGrainWidth") },
                  { value: "length", label: t("Edit.crossGrainLength") },
                ],
                value: fab.crossGrainAxis === "length" ? "length" : "width",
                onChange: (axis) => change(() => {
                  fab.crossGrainAxis = axis;
                }),
                ariaLabel: t("Edit.crossGrain"),
                fill: true,
              }),
            ]),
            el("button", {
              type: "button",
              class: `menu-item edit-fabric-nap ${fab.directional ? "active" : ""}`.trim(),
              "aria-pressed": String(!!fab.directional),
              title: t("Edit.napTitle"),
              onclick: () => change(() => {
                fab.directional = !fab.directional;
              }),
            }, [icon("south"), t("Edit.nap")]),
            el("button", {
              type: "button",
              class: `menu-item edit-fabric-folded ${fab.folded ? "active" : ""}`.trim(),
              "aria-pressed": String(!!fab.folded),
              title: t("Edit.foldedTitle"),
              onclick: () => change(() => {
                fab.folded = !fab.folded;
                // Folded, a pair needs one placement and a piece on the fold isn't unfolded.
                Engine.syncLayoutCopies();
              }),
            }, [icon("flip"), t("Edit.folded")]),
            size("gap"),
            ...renderLayOut(actions),
          ]
        : [el("p", { class: "edit-drawer-empty" }, [t("Edit.noFabric")])]),
    ],
    isCollapsed,
    onToggle,
  );
}

/**
 * Alterations, on the picked piece: slash and spread, or a bust adjustment. Each is set up here,
 * with its handles on the pattern, then applied (or cancelled). An applied one can be changed
 * again or taken back.
 */
function renderAlterations(
  actions: DrawerActions,
  isCollapsed: boolean,
  onToggle: (id: DrawerSectionId, sectionEl: HTMLElement, toggleBtn: HTMLElement) => void,
): HTMLElement {
  const alter = AlterEngine.alterState;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };

  if (alter.mode === "slash_spread") {
    return renderCollapsibleSection("alterations", t("Edit.alterations"), renderSlashSpread(redraw, actions), isCollapsed, onToggle);
  }
  if (alter.mode === "bust_adjustment") {
    return renderCollapsibleSection("alterations", t("Edit.alterations"), renderBustAdjustment(redraw, actions), isCollapsed, onToggle);
  }

  const layer = Engine.getActiveLayer();
  const piece = layer?.name || t("Edit.piece");
  const start = (mode: "slash_spread" | "bust_adjustment") => {
    if (mode === "slash_spread") AlterEngine.startAlteration("slash_spread");
    else AlterEngine.startBustAdjustment();
    // One step in the history, named for it, when it's applied.
    Engine.setPendingHistoryLabel(mode === "slash_spread" ? t("Edit.slashSpread") : t("Edit.bustAdjustment"));
    redraw();
  };
  const rows: HTMLElement[] = [];
  const record = layer?.data?.alterationRecord;
  if (layer && (layer.data?.isAlteredLayer || record)) {
    const kind = record?.type === "slash_spread" ? t("Edit.slashSpread") : t("Edit.bustAdjustment");
    const detail = record
      ? `${record.spreadDirection === "remove" ? t("Edit.overlap") : t("Edit.spread")} ${record.spreadAmount} ${record.spreadUnit}`
      : "";
    rows.push(el("div", { class: "edit-alteration-card" }, [
      el("div", { class: "edit-alteration-card-title" }, [
        icon(record?.type === "slash_spread" ? "call_split" : "tune"),
        el("strong", {}, [kind]),
        ...(detail ? [el("span", { class: "edit-alteration-card-detail" }, [detail])] : []),
      ]),
      el("div", { class: "edit-alteration-card-actions" }, [
        el("button", {
          type: "button",
          class: "btn-ghost edit-alteration-revert",
          title: t("Edit.revertTitle"),
          onclick: () => {
            Engine.setPendingHistoryLabel(t("Edit.revertedAlteration"));
            AlterEngine.revertAlteration(layer);
            redraw();
          },
        }, [icon("undo"), t("Edit.revert")]),
        el("button", {
          type: "button",
          class: "btn-primary edit-alteration-reopen",
          title: t("Edit.reopenTitle"),
          onclick: () => {
            AlterEngine.reopenAlteration(layer);
            Engine.setPendingHistoryLabel(t("Edit.changedAlteration"));
            redraw();
          },
        }, [icon("edit"), t("Edit.change")]),
      ]),
    ]));
  }
  rows.push(
    el("button", { type: "button", class: "menu-item edit-start-slash", title: t("Edit.slashSpreadTitle").replace("{piece}", piece), onclick: () => start("slash_spread") }, [
      t("Edit.slashSpread"),
    ]),
    el("button", { type: "button", class: "menu-item edit-start-bust", title: t("Edit.bustAdjustmentTitle").replace("{piece}", piece), onclick: () => start("bust_adjustment") }, [
      t("Edit.bustAdjustment"),
    ]),
  );
  return renderCollapsibleSection("alterations", t("Edit.alterations"), rows, isCollapsed, onToggle);
}

/** A field in the drawer: a label over its control. */
function field(label: string, control: HTMLElement) {
  return el("div", { class: "edit-drawer-field" }, [el("label", {}, [label]), control]);
}

/** How much to spread (or overlap), in its unit. */
function amountStepper(onChange: () => void, redraw: () => void, ariaLabel: string) {
  const alter = AlterEngine.alterState;
  const unit = alter.spreadUnit === "cm" ? "cm" : "in";
  const stepper = renderStepper(alter.spreadAmount, 0, 50, (val) => {
    alter.spreadAmount = val;
    onChange();
  }, unit === "cm" ? 0.5 : 0.125, false, (v) => AlterEngine.formatFractionOrDecimal(v, unit), {
    unit,
    onToggleUnit: () => {
      alter.spreadUnit = unit === "in" ? "cm" : "in";
      alter.spreadAmount = unit === "in" ? Number((alter.spreadAmount * 2.54).toFixed(1)) : Number((alter.spreadAmount / 2.54).toFixed(2));
      onChange();
      redraw();
    },
  });
  stepper.querySelector("input")?.setAttribute("aria-label", ariaLabel);
  return stepper;
}

function renderSlashSpread(redraw: () => void, _actions: DrawerActions): HTMLElement[] {
  const alter = AlterEngine.alterState;
  const hasLine = alter.slashStart !== null && alter.slashEnd !== null;
  const out: HTMLElement[] = [el("p", { class: "edit-drawer-note" }, [hasLine ? t("Edit.hintSlashSet") : t("Edit.hintSlash")])];
  if (!hasLine) return out;
  const apply = () => {
    AlterEngine.applySpread();
    _actions.refreshCanvas();
  };
  const angle = renderStepper(Math.round(AlterEngine.getSlashAngle() * 10) / 10, null, null, (val) => {
    AlterEngine.setSlashAngle(val);
    _actions.refreshCanvas();
  }, 1, false, (v) => `${v}°`);
  angle.querySelector("input")?.setAttribute("aria-label", t("Edit.slashAngle"));
  out.push(
    field(t("Edit.slashMethod"), renderSegmentedControl<"cut" | "move_nodes">({
      options: [
        { value: "cut", label: t("Edit.slashCut") },
        { value: "move_nodes", label: t("Edit.slashStretch") },
      ],
      value: alter.slashMethod === "move_nodes" ? "move_nodes" : "cut",
      onChange: (m) => {
        AlterEngine.setSlashMethod(m);
        redraw();
      },
      ariaLabel: t("Edit.slashMethod"),
      fill: true,
    })),
    field(t("Edit.amount"), amountStepper(apply, redraw, t("Edit.amount"))),
    field(t("Edit.direction"), renderSegmentedControl<"add" | "remove">({
      options: [
        { value: "add", label: t("Edit.spread") },
        { value: "remove", label: t("Edit.overlap") },
      ],
      value: alter.spreadDirection === "remove" ? "remove" : "add",
      onChange: (d) => {
        alter.spreadDirection = d;
        apply();
        redraw();
      },
      ariaLabel: t("Edit.direction"),
      fill: true,
    })),
    field(t("Edit.spreadType"), renderSegmentedControl<"pivot" | "parallel">({
      options: [
        { value: "pivot", label: t("Edit.pivot") },
        { value: "parallel", label: t("Edit.parallel") },
      ],
      value: alter.spreadType === "parallel" ? "parallel" : "pivot",
      onChange: (v) => {
        alter.spreadType = v;
        apply();
        redraw();
      },
      ariaLabel: t("Edit.spreadType"),
      fill: true,
    })),
    field(t("Edit.angle"), angle),
  );
  return out;
}

function renderBustAdjustment(redraw: () => void, actions: DrawerActions): HTMLElement[] {
  const alter = AlterEngine.alterState;
  const variant = AlterEngine.getBustVariant(alter.bustPatternType);
  const apply = () => {
    AlterEngine.applyBustAdjust();
    actions.refreshCanvas();
  };
  const saUnit = AlterEngine.getBustSeamAllowanceUnit() === "cm" ? "cm" : "in";
  const sa = renderStepper(AlterEngine.getBustSeamAllowanceValue(), 0, 20, (val) => {
    AlterEngine.setBustSeamAllowance(`${val} ${saUnit}`);
    actions.refreshCanvas();
  }, saUnit === "cm" ? 0.25 : 0.125, false, (v) => AlterEngine.formatFractionOrDecimal(v, saUnit), {
    unit: saUnit,
    onToggleUnit: () => {
      const v = AlterEngine.getBustSeamAllowanceValue();
      if (saUnit === "in") {
        AlterEngine.setBustSeamAllowanceUnit("cm");
        AlterEngine.setBustSeamAllowance(`${Number((v * 2.54).toFixed(1))} cm`);
      } else {
        AlterEngine.setBustSeamAllowanceUnit("in");
        AlterEngine.setBustSeamAllowance(`${Number((v / 2.54).toFixed(3))} in`);
      }
      redraw();
    },
  });
  sa.querySelector("input")?.setAttribute("aria-label", t("Edit.bustSeamAllowance"));

  const templateButton = (iconName: IconName, title: string, onclick: () => void, iconStyle?: string) =>
    el("button", {
      type: "button",
      class: "btn-ghost icon-only edit-row-btn",
      title,
      onclick: () => {
        onclick();
        actions.refreshCanvas();
      },
    }, [icon(iconName, { ...(iconStyle ? { style: iconStyle } : {}) })]);

  return [
    el("p", { class: "edit-drawer-note" }, [t("Edit.hintBust")]),
    el("div", { class: "edit-drawer-field" }, [el("label", {}, [t("Edit.bustStyle")])]),
    el("div", { class: "edit-bust-variants", role: "radiogroup", "aria-label": t("Edit.bustStyle") }, Object.values(AlterEngine.BUST_VARIANTS).map((v) =>
      el("button", {
        type: "button",
        class: `menu-item ${v.id === variant.id ? "active" : ""}`.trim(),
        role: "radio",
        "aria-checked": String(v.id === variant.id),
        onclick: () => {
          AlterEngine.setBustPatternType(v.id as typeof alter.bustPatternType);
          redraw();
        },
      }, [icon(v.id === variant.id ? "radio_button_checked" : "radio_button_unchecked"), t(`Bust.variants.${v.id}`)]),
    )),
    ...(variant.reminder ? [el("p", { class: "edit-drawer-note" }, [t(`Bust.reminders.${variant.id}`)])] : []),
    el("div", { class: "edit-drawer-field" }, [
      el("label", {}, [t("Edit.bustTemplate")]),
      el("div", { class: "edit-drawer-row" }, [
        templateButton("flip", t("Edit.flipTemplateH"), () => AlterEngine.flipBustTemplate()),
        templateButton("rotate_right", t("Edit.rotateTemplate"), () => AlterEngine.rotateBustTemplate(90)),
      ]),
    ]),
    field(t("Edit.bustSeamAllowance"), sa),
    field(t("Edit.amount"), amountStepper(apply, redraw, t("Edit.amount"))),
    field(t("Edit.direction"), renderSegmentedControl<"add" | "remove">({
      options: [
        { value: "add", label: t("Edit.fba") },
        { value: "remove", label: t("Edit.sba") },
      ],
      value: alter.spreadDirection === "remove" ? "remove" : "add",
      onChange: (d) => {
        alter.spreadDirection = d;
        apply();
        redraw();
      },
      ariaLabel: t("Edit.direction"),
      fill: true,
    })),
    el("button", {
      type: "button",
      class: `menu-item edit-show-original ${alter.showOriginalPiece ? "active" : ""}`.trim(),
      "aria-pressed": String(!!alter.showOriginalPiece),
      onclick: () => {
        AlterEngine.toggleShowOriginalPiece();
        redraw();
      },
    }, [icon("visibility"), t("Edit.showOriginal")]),
  ];
}

/** Download: the edited pattern as an SVG, or a PDF to print, or a scrambled copy for bug reports. */
function renderDownload(
  isCollapsed: boolean,
  onToggle: (id: DrawerSectionId, sectionEl: HTMLElement, toggleBtn: HTMLElement) => void,
): HTMLElement {
  const download = (format: "svg" | "pdf") =>
    showExportModal({
      formats: ["svg", "pdf"],
      defaultFormat: format,
      defaultNameSuffix: "-edited",
      onExport: async (fmt, name, extra) => {
        const svg = Engine.exportSVG();
        const { exportSvgContent } = await import("@/lib/pdf-export");
        await exportSvgContent(svg, fmt, name, extra.loadAfterExport, extra.pdfOptions);
      },
    });

  const downloadScrambled = async () => {
    let svg = Engine.exportSVG();
    if (!svg) {
      svg = state.currentSvg || "";
    }
    if (!svg && state.fileData) {
      try {
        svg = await state.fileData.text();
      } catch {}
    }
    if (!svg) return;
    const { scrambleSvg } = await import("@/lib/obfuscate");
    const { downloadBlob } = await import("@/lib/pdf-export");
    const scrambled = scrambleSvg(svg);
    const blob = new Blob([scrambled], { type: "image/svg+xml" });
    const baseName = (state.currentFileName || "pattern").replace(/\.[^/.]+$/, "");
    await downloadBlob(blob, `${baseName}-scrambled.svg`);
    showToast(t("Edit.downloadScrambledToast"));
  };

  return renderCollapsibleSection(
    "download",
    t("Edit.download"),
    [
      el("button", { type: "button", class: "menu-item", onclick: () => download("svg") }, [icon("description"), t("Edit.downloadSvg")]),
      el("button", { type: "button", class: "menu-item", onclick: () => download("pdf") }, [icon("picture_as_pdf"), t("Edit.downloadPdf")]),
      el("button", {
        type: "button",
        class: "menu-item edit-download-scrambled",
        title: t("Edit.downloadScrambledTitle"),
        onclick: downloadScrambled,
      }, [
        icon("bug_report"),
        t("Edit.downloadScrambled"),
      ]),
    ],
    isCollapsed,
    onToggle,
  );
}

export function renderEditDrawer(actions: DrawerActions, options?: { animate?: boolean }): HTMLElement {
  const collapsed = loadCollapsedSections();
  const onToggle = (id: DrawerSectionId, sectionEl: HTMLElement, toggleBtn: HTMLElement) => {
    collapsed[id] = !collapsed[id];
    saveCollapsedSections(collapsed);
    const nowCollapsed = !!collapsed[id];
    sectionEl.classList.toggle("is-collapsed", nowCollapsed);
    toggleBtn.setAttribute("aria-expanded", String(!nowCollapsed));
    toggleBtn.title = nowCollapsed ? t("Edit.expandSection") : t("Edit.collapseSection");
  };

  const isAlterActive = AlterEngine.alterState.mode !== "none";
  const piecesSection = renderPieces(actions, !!collapsed.pieces, onToggle);
  const alterationsSection = renderAlterations(actions, isAlterActive ? false : !!collapsed.alterations, onToggle);
  const fabricSection = renderFabric(actions, !!collapsed.fabric, onToggle);
  const historySection = renderHistory(actions, !!collapsed.history, onToggle);
  const downloadSection = renderDownload(!!collapsed.download, onToggle);

  const sections = isAlterActive
    ? [alterationsSection, piecesSection, fabricSection, historySection, downloadSection]
    : [piecesSection, alterationsSection, fabricSection, historySection, downloadSection];

  const contentEl = el("div", { class: "sidebar-content edit-drawer-content" }, sections);
  attachScrollPersistence(contentEl, getPatternDrawerScrollKey(), "y");

  const shouldAnimate = options?.animate !== false;

  const patternName = state.currentFileName || (state.fileData as File)?.name || "";
  const drawerToggle = el(
    "button",
    {
      type: "button",
      class: "btn-ghost icon-only btn-edit-drawer edit-drawer-close active",
      title: t("Edit.hidePieces"),
      "aria-label": t("Edit.hidePieces"),
      onclick: actions.close,
    },
    [icon("view_sidebar")],
  );

  return el("aside", {
    class: `edit-drawer${shouldAnimate ? "" : " drawer-no-animate"}`,
    "aria-label": t("Edit.pieces"),
  }, [
    el("div", { class: "edit-drawer-header" }, [
      el("span", { class: "edit-drawer-title", title: patternName || t("Edit.pattern") }, [
        formatPatternName(patternName) || t("Edit.pattern"),
      ]),
      drawerToggle,
    ]),
    contentEl,
  ]);
}

/** Adds an SVG file as a new piece, at its own size. */
async function importSvgAsPiece(file: File): Promise<void> {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  const svgText = await file.text();
  const { svg: prepared, wPx, hPx, viewBoxStr } = Engine.prepareSvgForPaperImport(svgText);
  const { inlineStyles } = await import("@/worker/svg-processor");
  const finalSvg = inlineStyles(prepared);
  Engine.pushHistory(t("Edit.historyImport"));
  const empty = scope.project.layers.find(
    (l) => l.name !== "Background" && l.children.filter((c) => c.name !== "fabricBoundary" && !c.data?.isHelper).length === 0,
  );
  const layer = empty || new scope.Layer();
  layer.name = Engine.paperSafeName(file.name);
  layer.activate();
  await new Promise<void>((resolve, reject) => {
    scope.project.importSVG(finalSvg, {
      onLoad: async (item: paper.Item) => {
        if (!item) return resolve();

        await Engine.waitForImportedRasters(item);
        Engine.scaleImportedSvg(item, scope, { wPx, hPx, viewBoxStr });
        // No clipping masks; outlines only.
        item.getItems({ match: (i: paper.Item) => !!i.clipMask }).forEach((c: paper.Item) => {
          c.clipMask = false;
          if (c.parent && "clipped" in c.parent) (c.parent as paper.Group).clipped = false;
          c.remove();
        });
        item.getItems({
          match: (i: paper.Item) => (i.className === "Group" || i.className === "Layer") && (i as paper.Group).clipped,
        }).forEach((g) => {
          (g as paper.Group).clipped = false;
        });
        Engine.normalizeImportedStrokes(item, scope);
        const fab = Engine.settings.fabricDimensions;
        if (fab.width > 0 && fab.length > 0) item.position = new scope.Point((fab.width * 96) / 2, (fab.length * 96) / 2);
        Engine.unpackImportedSvgLayers(item, file.name);
        Engine.saveSettings();
        scope.view.update();
        resolve();
      },
      onError: (err: unknown) => reject(err),
    });
  });
}
