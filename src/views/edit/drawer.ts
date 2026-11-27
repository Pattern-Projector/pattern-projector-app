/**
 * The edit view's own panel, in a drawer from the right (like the menu, from the left): the
 * pattern's pieces, its fabrics and its layers, with Download, Undo and Redo in its header. The canvas stays usable
 * while it's open.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { state } from "@/state";
import { confirm } from "@/components/modal";
import { showExportModal } from "@/components/export-modal";
import * as Engine from "@/views/edit/engine";
import { sizeText } from "@/views/edit/fabric-pages";
import { cutLabelText, describeCutting, fabricName, getOpenCuttingPiece, isTracedPiece, openCuttingAt, renderCuttingEditor, setOpenCuttingPiece } from "@/views/edit/cutting";
import { renameInput } from "@/views/edit/rename-input";
import * as AlterEngine from "@/views/edit/alter-engine";
import {
  findPiecesState,
  openFindPiecesWizard,
  renderFindPiecesDiscoveryBanner,
} from "@/views/edit/find-pieces";
import { isJoiningPieces, isPickedToJoin, startJoiningPieces, toggleJoinPiece } from "@/views/edit/join-pieces";
import { createLayerList } from "@/components/layer-list";
import { anchoredPopover } from "@/components/anchored-popover";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { icon, type IconName } from "@/lib/icons";
import { saveButton, undoRedoButtons } from "@/views/edit/undo-redo";

type DrawerSectionId = "pieces" | "fabrics" | "layers";

const DEFAULT_COLLAPSED_SECTIONS: Record<DrawerSectionId, boolean> = {
  pieces: false,
  fabrics: false,
  layers: false,
};

const drawerOpenByPattern = new Map<string, boolean>();
const collapsedByPattern = new Map<string, Record<DrawerSectionId, boolean>>();

function resolvePatternKey(patternId?: string): string {
  return patternId || state.currentProjectId || state.currentFileName || (state.fileData as File)?.name || "default";
}

export function hydrateDrawerViewState(patternId: string, view?: { drawerOpen?: boolean; collapsed?: string[] }): void {
  if (!view) return;
  if (typeof view.drawerOpen === "boolean") {
    drawerOpenByPattern.set(patternId, view.drawerOpen);
  }
  if (Array.isArray(view.collapsed)) {
    const sections = { ...DEFAULT_COLLAPSED_SECTIONS };
    (Object.keys(sections) as DrawerSectionId[]).forEach((k) => {
      sections[k] = view.collapsed!.includes(k);
    });
    collapsedByPattern.set(patternId, sections);
  }
}

export function loadPatternDrawerOpen(patternId?: string): boolean {
  const key = resolvePatternKey(patternId);
  const cached = drawerOpenByPattern.get(key);
  if (cached !== undefined) return cached;
  // First time visiting edit view: closed on phones so the full canvas is shown, open on wider screens.
  if (typeof window !== "undefined" && window.innerWidth < 720) return false;
  return true;
}

export function savePatternDrawerOpen(open: boolean, patternId?: string): void {
  const key = resolvePatternKey(patternId);
  drawerOpenByPattern.set(key, open);
  if (state.currentProjectId) {
    void import("@/lib/storage").then(({ updateProjectView }) =>
      updateProjectView(state.currentProjectId!, { drawerOpen: open }),
    );
  }
}

export function loadCollapsedSections(patternId?: string): Record<DrawerSectionId, boolean> {
  const defaults = { ...DEFAULT_COLLAPSED_SECTIONS };
  const key = resolvePatternKey(patternId);
  const cached = collapsedByPattern.get(key);
  if (cached) return { ...defaults, ...cached };

  if (Engine.settings?.drawerCollapsedSections) {
    return { ...defaults, ...Engine.settings.drawerCollapsedSections };
  }

  return defaults;
}

function saveCollapsedSections(sections: Record<DrawerSectionId, boolean>, patternId?: string): void {
  const key = resolvePatternKey(patternId);
  collapsedByPattern.set(key, { ...sections });

  if (state.currentProjectId) {
    const collapsed = (Object.keys(sections) as DrawerSectionId[]).filter((k) => sections[k]);
    void import("@/lib/storage").then(({ updateProjectView }) =>
      updateProjectView(state.currentProjectId!, { collapsed }),
    );
  }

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
  save?: () => void;
  isDirty?: boolean;
  selectPenTool?: () => void;
  /** Picks a fabric on the canvas (Select, with its settings in the top bar) and shows its page. */
  pickFabric?: (id: string) => void;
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


/**
 * A small icon button. `label` is the short name shown under "Show button labels"; `title` is the
 * tooltip. `plain` is for icons that say what they do (⋮): no tooltip or label, just a name for
 * screen readers.
 */
function smallButton(
  iconName: IconName,
  title: string,
  onclick: (e: Event) => void,
  opts: { label?: string; className?: string; disabled?: boolean; plain?: boolean; row?: boolean } = {},
) {
  const { label, className = "", disabled = false, plain = false, row = true } = opts;
  return el("button", {
    type: "button",
    class: `btn-ghost icon-only ${row ? "edit-row-btn" : ""} ${className} ${disabled ? "disabled" : ""}`.trim(),
    ...(plain ? { "aria-label": title } : { title, ...(label ? { "data-label": label } : {}) }),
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
    canShowOnly ? t("Edit.hidePieceOrShowOnly") : visible ? t("Common.hide") : t("Common.show"),
    () => {
      if (held) return;
      Engine.setLayerVisible(layer, !visible);
      actions.refresh();
      actions.refreshCanvas();
    },
    { className: "edit-piece-visibility" },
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

/** The menu a piece's ⋮ button opens: its alterations, renaming it and deleting it. */
/** The menus that open from the drawer's buttons (a piece's ⋮, Download): one open at a time. */
const drawerMenu = anchoredPopover();

type DrawerMenuItem = { icon: IconName; label: string; title?: string; className: string; danger?: boolean; disabled?: boolean; run: () => void | Promise<void> };

/** Opens a menu of `items` anchored to `btn` using the given popover controller. */
export function openMenuPopover(
  popover: ReturnType<typeof anchoredPopover>,
  btn: HTMLElement,
  menuLabel: string,
  menuClass: string,
  items: (DrawerMenuItem | "divider")[],
): void {
  if (popover.isOpen() && btn.getAttribute("aria-expanded") === "true") {
    popover.close();
    return;
  }
  popover.close();
  const rows = items.map((item) => {
    if (item === "divider") return el("div", { class: "dropdown-divider", role: "separator" });
    const choose = () => {
      if (item.disabled) return;
      popover.close();
      void item.run();
    };
    return el("div", {
      class: `dropdown-item ${item.className} ${item.danger ? "danger" : ""} ${item.disabled ? "disabled" : ""}`.trim(),
      role: "menuitem",
      tabindex: "0",
      ...(item.disabled ? { "aria-disabled": "true" } : {}),
      title: item.title ?? "",
      onclick: (e: Event) => {
        e.stopPropagation();
        choose();
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          choose();
        }
      },
    }, [icon(item.icon), item.label]);
  });
  const menu = el("div", { class: `dropdown-menu ${menuClass}`, role: "menu", "aria-label": menuLabel }, rows);
  btn.setAttribute("aria-expanded", "true");
  btn.classList.add("is-open");
  popover.show(menu, btn, () => {
    btn.setAttribute("aria-expanded", "false");
    btn.classList.remove("is-open");
  });
  rows.find((r) => r.getAttribute("role") === "menuitem")?.focus();
}

/** A button that opens a menu of `items` under it. */
function menuButton(
  iconName: IconName,
  title: string,
  menuLabel: string,
  menuClass: string,
  items: (DrawerMenuItem | "divider")[],
  opts: { label?: string; className?: string; plain?: boolean; row?: boolean },
): HTMLElement {
  const btn = smallButton(iconName, title, () => openMenuPopover(drawerMenu, btn, menuLabel, menuClass, items), opts);
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");
  return btn;
}

/** Alteration menu items for a piece (shared by the piece row's ⋮ menu and the Select toolbar's Alter button). */
export function buildPieceAlterationMenuItems(layer: paper.Layer, name: string, redraw: () => void): DrawerMenuItem[] {
  const pick = () => {
    if (layer === Engine.getActiveLayer()) return;
    layer.activate();
    Engine.settings.activeLayerName = layer.name;
  };
  const record = layer.data?.alterationRecord;
  const altered = !!(layer.data?.isAlteredLayer || record);
  const locked = Engine.isLayerLocked(layer);

  return [
    {
      icon: "call_split",
      label: t("Edit.slashSpread"),
      title: t("Edit.slashSpreadTitle").replace("{piece}", name),
      className: "edit-start-slash",
      disabled: locked,
      run: () => {
        pick();
        AlterEngine.startAlteration("slash_spread");
        // One step in the history, named for it, when it's applied.
        Engine.setPendingHistoryLabel(t("Edit.slashSpread"));
        redraw();
      },
    },
    {
      icon: "add_seam",
      label: t("Edit.addSeam"),
      title: t("Edit.addSeamTitle").replace("{piece}", name),
      className: "edit-start-seam",
      disabled: locked,
      run: () => {
        pick();
        AlterEngine.startAlteration("add_seam");
        Engine.setPendingHistoryLabel(t("Edit.addSeam"));
        redraw();
      },
    },
    {
      icon: "tune",
      label: t("Edit.bustAdjustment"),
      title: t("Edit.bustAdjustmentTitle").replace("{piece}", name),
      className: "edit-start-bust",
      disabled: locked,
      run: () => {
        pick();
        AlterEngine.startBustAdjustment();
        Engine.setPendingHistoryLabel(t("Edit.bustAdjustment"));
        redraw();
      },
    },
    ...(altered
      ? [
          {
            icon: "edit",
            label: t("Edit.reopenTitle"),
            className: "edit-alteration-reopen",
            run: () => {
              pick();
              AlterEngine.reopenAlteration(layer);
              Engine.setPendingHistoryLabel(t("Edit.changedAlteration"));
              redraw();
            },
          } satisfies DrawerMenuItem,
          {
            icon: "undo",
            label: t("Edit.revertAlteration"),
            title: t("Edit.revertAlteration"),
            className: "edit-alteration-revert",
            run: () => {
              Engine.setPendingHistoryLabel(t("Edit.revertedAlteration"));
              AlterEngine.revertAlteration(layer);
              redraw();
            },
          } satisfies DrawerMenuItem,
        ]
      : []),
  ];
}

function pieceMenuButton(layer: paper.Layer, name: string, rename: () => void, actions: DrawerActions): HTMLElement {
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const showOnly = () => {
    Engine.setLayersVisible(pieceLayers().filter((l) => l !== layer && Engine.isLayerVisible(l)), false);
    if (!Engine.isLayerVisible(layer)) Engine.setLayerVisible(layer, true);
    redraw();
  };

  const items: (DrawerMenuItem | "divider")[] = [
    ...buildPieceAlterationMenuItems(layer, name, redraw),
    "divider",
    ...(pieceLayers().length > 1
      ? [{ icon: "visibility" as const, label: t("Edit.showOnlyThisPiece"), className: "edit-piece-show-only", run: showOnly }]
      : []),
    // Not while splitting, nor for an altered piece (its alteration couldn't be taken back).
    ...(pieceLayers().length > 1 && Engine.canJoinPiece(layer) && !Engine.isLayerLocked(layer) && !findPiecesState.active
      ? [{
          icon: "unite" as const,
          label: t("Edit.joinWithPieces"),
          className: "edit-piece-join",
          run: () => {
            startJoiningPieces(layer);
            redraw();
          },
        }]
      : []),
    { icon: "edit", label: t("Common.rename"), className: "edit-piece-rename-item", run: rename },
    {
      icon: "delete",
      label: t("Common.delete"),
      className: "edit-piece-delete",
      danger: true,
      run: async () => {
        if (!(await confirm(t("Common.confirmDelete").replace("{name}", name)))) return;
        Engine.pushHistory(t("Edit.historyDeletePiece"));
        layer.remove();
        if (Engine.settings.activeLayerName === name) Engine.settings.activeLayerName = pieceLayers()[0]?.name;
        // Its copies on the layout go too.
        Engine.syncLayoutCopies();
        Engine.saveSettings();
        redraw();
      },
    },
  ];

  return menuButton("more_vert", t("Common.more"), name, "edit-piece-menu", items, { plain: true, className: "edit-piece-more" });
}

/**
 * Keeps a field being typed in on screen: once the on-screen keyboard is up (the drawer moves up
 * above it), the field is scrolled into the part of the drawer you can see.
 */
function keepInView(field: HTMLElement) {
  const vv = window.visualViewport;
  const show = () => {
    if (field.isConnected) field.scrollIntoView({ block: "nearest" });
  };
  show();
  if (!vv) return;
  const onResize = () => window.setTimeout(show, 50);
  vv.addEventListener("resize", onResize);
  field.addEventListener("blur", () => vv.removeEventListener("resize", onResize), { once: true });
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
    const name = Engine.nextPieceName();
    const layer = new Engine.paperScope.Layer();
    layer.name = name;
    Engine.markMadeByHand(layer);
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
    const name = layer.data?.isMarkings ? t("Edit.markings") : (rawName || `${t("Edit.piece")} ${layers.length - i}`);
    const nameEl = el("span", { class: "edit-piece-name" }, [name]);

    const rename = () => {
      const input = renameInput(layer, name, actions, "edit-piece-rename");
      input.onclick = (e) => e.stopPropagation();
      drawerMenu.close();
      nameEl.replaceWith(input);
      input.focus();
      input.select();
      keepInView(input);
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
    // How the row was last pressed: a long touch also sends a right-click, which mustn't open the
    // menu over the name being typed.
    let pressedWith = "mouse";
    nameEl.onpointerup = nameEl.onpointercancel = nameEl.onpointerleave = () => {
      if (holdTimer !== null) clearTimeout(holdTimer);
      holdTimer = null;
    };

    // What it's cut as, at the end of the row (a seal with a question mark while it's a guess, a
    // tick once it's the person's); a traced piece's as its label says it. A tap opens it under the
    // row to change it.
    const traced = isTracedPiece(layer);
    const cuts = traced || Engine.isCutPiece(layer);
    const cutting = traced ? { text: cutLabelText(layer), guessed: !Engine.getCutting(layer).confirmed } : cuts ? describeCutting(layer) : null;
    const isOpen = cuts && getOpenCuttingPiece() === layer;
    // Opened, it's scrolled into view whole; closed, the row stays.
    const toggleCutting = () => {
      if (isOpen) {
        setOpenCuttingPiece(null);
        actions.refresh();
        actions.refreshCanvas();
      } else {
        openCuttingAt(layer.name);
      }
    };
    const cuttingLine = cutting
      ? el("button", {
          type: "button",
          class: `edit-piece-cutting-line ${cutting.guessed ? "is-guessed" : ""}`.trim(),
          title: cutting.guessed ? t("Edit.cuttingGuessed") : t("Edit.cutting"),
          "aria-expanded": String(isOpen),
          onclick: (e: Event) => {
            e.stopPropagation();
            toggleCutting();
          },
        }, [icon(cutting.guessed ? "seal_question" : "seal_check", { class: "edit-piece-cutting-mark" }), cutting.text])
      : null;

    const row = el("div", {
      class: `menu-item edit-piece ${isActive ? "active" : ""} ${visible ? "" : "is-hidden"} ${isPickedToJoin(layer) ? "is-join-picked" : ""}`.trim(),
      role: "button",
      tabindex: "0",
      title: isActive ? t("Edit.activePiece") : t("Edit.pickPiece"),
      "aria-pressed": String(isActive),
      onclick: (e: MouseEvent) => {
        // Picking pieces to join: a tap picks this one, or lets it go.
        if (isJoiningPieces()) {
          toggleJoinPiece(layer);
          actions.refresh();
          actions.refreshCanvas();
          return;
        }
        // With what it's cut as on the row, a tap on the row opens that too (or closes it), as a
        // tap on what it's cut as does. Not the second tap of a double-click, which renames.
        const cutting = cuttingLine && e.detail < 2;
        // In Select, the piece is picked, to move or turn.
        const pickWhole = Engine.settings.activeTool === "select" && visible && !Engine.isLayerLocked(layer);
        if (layer === Engine.getActiveLayer() && (!pickWhole || Engine.isPiecePicked())) {
          if (cutting) toggleCutting();
          return;
        }
        layer.activate();
        Engine.settings.activeLayerName = layer.name;
        if (pickWhole) {
          Engine.paperScope?.project.deselectAll();
          Engine.setPickedPath(null);
          Engine.setPiecePicked(true);
          Engine.updateLayoutSelectionBoxes();
        }
        Engine.saveSettings();
        if (cutting) {
          toggleCutting();
          return;
        }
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
      onpointerdown: (e: PointerEvent) => {
        pressedWith = e.pointerType;
      },
      // A right-click on the row opens its menu, as the ⋮ button does. On a touch screen the menu
      // opens only from ⋮: holding the name renames it.
      oncontextmenu: (e: MouseEvent) => {
        if ((e.target as HTMLElement).closest("input")) return;
        e.preventDefault();
        if (pressedWith !== "mouse") return;
        (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".edit-piece-more")?.click();
      },
    }, [
      nameEl,
      ...(cuttingLine ? [cuttingLine] : []),
      visibilityButton(layer, visible, actions),
      pieceMenuButton(layer, name, rename, actions),
    ]);
    return isOpen ? el("div", { class: "edit-piece-open" }, [row, renderCuttingEditor(layer, actions)]) : row;
  });

  const allLayers = pieceLayers();
  const allVisible = allLayers.length > 0 && allLayers.every((l) => Engine.isLayerVisible(l));
  const toggleAllPieces = () => {
    const targetVisible = !allVisible;
    Engine.setLayersVisible(allLayers, targetVisible);
    actions.refresh();
    actions.refreshCanvas();
  };

  // Splitting is done in the top toolbar, not here.
  const bannerOrWizard = findPiecesState.active ? null : renderFindPiecesDiscoveryBanner(actions, actions.selectPenTool);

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
              allVisible ? t("Common.hideAll") : t("Common.showAll"),
              toggleAllPieces,
              { label: allVisible ? t("Common.hideAll") : t("Common.showAll") },
            ),
          ]
        : []),
      smallButton("auto_fix_high", t("Edit.findPiecesTitle"), () => openFindPiecesWizard(actions), { label: t("Edit.split") }),
      smallButton("add", t("Edit.addPiece"), addPiece, { label: t("Common.add") }),
      smallButton("upload_file", t("Edit.importSvg"), () => fileInput.click(), { label: t("Edit.addSvg") }),
    ],
  );
}

/**
 * The pattern's layers (sizes, views): shown or hidden across every piece. Only for a pattern
 * that has them.
 */
/**
 * The fabrics: one row each (its name and size), which picks it and shows its page. The header
 * adds a fabric and shows or hides them all (hidden while tracing, say).
 */
function renderFabrics(
  actions: DrawerActions,
  isCollapsed: boolean,
  onToggle: (id: DrawerSectionId, sectionEl: HTMLElement, toggleBtn: HTMLElement) => void,
): HTMLElement {
  const shown = Engine.settings.showFabrics !== false;
  const picked = Engine.getSelectedFabric()?.id;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const rows = Engine.settings.fabrics.map((fabric) =>
    el("button", {
      type: "button",
      class: `menu-item edit-fabric-row ${fabric.id === picked ? "active" : ""}`.trim(),
      "data-fabric": fabric.id,
      onclick: () => actions.pickFabric?.(fabric.id),
    }, [
      el("span", { class: "edit-fabric-row-name" }, [fabricName(fabric.id)]),
      el("span", { class: "edit-fabric-row-size" }, [fabric.width > 0 ? sizeText(fabric) : t("Edit.fabricNoSize")]),
    ]),
  );
  const nextKind = Engine.nextFabricKind();
  const extra = [
    smallButton(shown ? "visibility" : "visibility_off", shown ? t("Edit.hideFabrics") : t("Edit.showFabrics"), () => {
      Engine.settings.showFabrics = !shown;
      Engine.syncLayoutCopies();
      Engine.saveSettings();
      redraw();
    }, { className: "edit-fabrics-shown", row: false }),
    ...(nextKind
      ? [smallButton("add", t("Edit.addFabric"), () => {
          Engine.pushHistory(t("Edit.addFabric"));
          const id = Engine.addFabricOfKind(nextKind).id;
          actions.pickFabric?.(id);
        }, { className: "edit-fabrics-add", row: false })]
      : []),
  ];
  return renderCollapsibleSection("fabrics", t("Edit.fabrics"), rows, isCollapsed, onToggle, extra);
}

function renderLayers(
  actions: DrawerActions,
  isCollapsed: boolean,
  onToggle: (id: DrawerSectionId, sectionEl: HTMLElement, toggleBtn: HTMLElement) => void,
): HTMLElement | null {
  const layers = Engine.settings.patternLayers || [];
  if (layers.length === 0) return null;
  const changed = () => {
    Engine.showPatternLayers();
    Engine.saveSettings();
    // Not a step, but saved with the pattern (the project view shows it).
    Engine.markChanged();
    actions.refresh();
    actions.refreshCanvas();
  };
  const allVisible = layers.every((l) => l.visible !== false);
  const toggleAllLayers = () => {
    Engine.setPatternLayersVisible(layers.map((l) => l.id), !allVisible);
    changed();
  };
  // Show all / Hide all is in the section's heading, not again above the sizes.
  const list = createLayerList(
    () => Engine.settings.patternLayers || [],
    changed,
    undefined,
    { showToggleAll: false },
  );
  return renderCollapsibleSection(
    "layers",
    t("Core.layers"),
    [el("div", { class: "edit-drawer-layers" }, [list.container])],
    isCollapsed,
    onToggle,
    [
      smallButton(
        allVisible ? "visibility" : "visibility_off",
        allVisible ? t("Common.hideAll") : t("Common.showAll"),
        toggleAllLayers,
        { label: allVisible ? t("Common.hideAll") : t("Common.showAll") },
      ),
    ],
  );
}

/** Download, in the drawer's header: the edited pattern as an SVG or a PDF. */
function downloadMenuButton(): HTMLElement {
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

  return menuButton("download", t("Common.download"), t("Common.download"), "edit-download-menu", [
    { icon: "description", label: t("Edit.downloadSvg"), className: "edit-download-svg", run: () => download("svg") },
    { icon: "picture_as_pdf", label: t("Edit.downloadPdf"), className: "edit-download-pdf", run: () => download("pdf") },
  ], { label: t("Common.download"), className: "edit-download", row: false });
}

export function renderEditDrawer(actions: DrawerActions, options?: { animate?: boolean }): HTMLElement {
  const collapsed = loadCollapsedSections();
  const onToggle = (id: DrawerSectionId, sectionEl: HTMLElement, toggleBtn: HTMLElement) => {
    collapsed[id] = !collapsed[id];
    saveCollapsedSections(collapsed);
    const nowCollapsed = !!collapsed[id];
    sectionEl.classList.toggle("is-collapsed", nowCollapsed);
    toggleBtn.setAttribute("aria-expanded", String(!nowCollapsed));
  };

  const piecesSection = renderPieces(actions, !!collapsed.pieces, onToggle);
  const fabricsSection = renderFabrics(actions, !!collapsed.fabrics, onToggle);
  const layersSection = renderLayers(actions, !!collapsed.layers, onToggle);

  const sections = [piecesSection, fabricsSection, ...(layersSection ? [layersSection] : [])];

  const contentEl = el("div", { class: "sidebar-content edit-drawer-content" }, sections);
  attachScrollPersistence(contentEl, getPatternDrawerScrollKey(), "y");

  const shouldAnimate = options?.animate !== false;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };

  const drawerToggle = el(
    "button",
    {
      type: "button",
      class: "btn-ghost icon-only btn-edit-drawer edit-drawer-close active",
      title: t("Common.collapse"),
      "aria-label": t("Common.collapse"),
      "data-label": t("Common.collapse"),
      onclick: actions.close,
    },
    [icon("view_sidebar")],
  );

  return el("aside", {
    class: `edit-drawer${shouldAnimate ? "" : " drawer-no-animate"}`,
    "aria-label": t("Edit.pieces"),
  }, [
    // The header is where it's dragged from, like the other floating panels.
    el("div", { class: "edit-drawer-header", title: t("Common.dragToMove") }, [
      el("span", { class: "floating-drag-handle floating-drag-handle-horizontal edit-drawer-grip", "aria-hidden": "true" }, [
        el("span", { class: "floating-drag-pill" }),
      ]),
      el("div", { class: "edit-drawer-header-actions" }, [
        ...undoRedoButtons(
          () => (actions.undo ? actions.undo() : Engine.undo() && redraw()),
          () => (actions.redo ? actions.redo() : Engine.redo() && redraw()),
        ),
        saveButton(() => actions.save?.(), !!actions.isDirty),
        downloadMenuButton(),
        drawerToggle,
      ]),
    ]),
    contentEl,
  ]);
}

/** Adds an SVG file as a new piece, at its own size. */
async function importSvgAsPiece(file: File): Promise<void> {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  const svgText = await file.text();
  const { svg: prepared, wPx, hPx, viewBoxStr, layers } = Engine.prepareSvgForPaperImport(svgText, Engine.settings.patternLayers, { cleanUp: true });
  Engine.settings.patternLayers = layers;
  const { inlineStyles } = await import("@/worker/svg-processor");
  const finalSvg = inlineStyles(prepared);
  Engine.pushHistory(t("Edit.historyImport"));
  const empty = scope.project.layers.find(
    (l) => l.name !== "Background" && l.children.filter((c) => c.name !== "fabricBoundary" && !c.data?.isHelper).length === 0,
  );
  const layer = empty || new scope.Layer();
  layer.name = Engine.uniquePieceName(Engine.paperSafeName(file.name), [layer]);
  // What's brought in is the pattern's, even in an empty piece made by hand: Split works on it.
  if (layer.data?.madeByHand) {
    const data = { ...layer.data };
    delete data.madeByHand;
    layer.data = data;
  }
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
        Engine.unpackImportedSvgLayers(item, file.name);
        Engine.showPatternLayers();
        Engine.saveSettings();
        scope.view.update();
        resolve();
      },
      onError: (err: unknown) => reject(err),
    });
  });
}
