/**
 * The edit view's own panel, in a drawer in the top right: the pattern's pieces, its fabrics, its
 * sizes and its layers. Its header is always on screen, with Undo, Redo, Save and the Pieces button
 * that opens and closes the rest under it. The canvas stays usable while it's open.
 */
import { el, showToast } from "@/lib/dom";
import { pressesControl } from "@/lib/focus";
import { bindHold } from "@/lib/hold";
import { t, tCount } from "@/lib/i18n";
import { state } from "@/state";
import type { Fabric } from "@/lib/cutting";
import { deletePieceLayer } from "@/views/edit/delete";
import * as Engine from "@/views/edit/engine";
import { sizeText } from "@/views/edit/fabric-pages";
import { getOpenCuttingPiece, isTracedPiece, openCuttingAt, renameOpenCuttingPiece, renderCuttingEditor, setOpenCuttingPiece } from "@/views/edit/cutting";
import { attachNameRenameTriggers, fabricRenameInput, renameInput, startRename } from "@/views/edit/rename-input";
import { largestTextInSelection } from "@/views/edit/picked-name";
import * as AlterEngine from "@/views/edit/alter-engine";
import { openAlterationPanel } from "@/views/edit/alteration-panel";
import {
  closeFindPiecesWizard,
  findPiecesState,
  openFindPiecesWizard,
  renderFindPiecesDiscoveryBanner,
} from "@/views/edit/find-pieces";
import { isJoiningPieces, isPickedToJoin, startJoiningPieces, toggleJoinPiece } from "@/views/edit/join-pieces";
import { createLayerList, type Layer, type ShowOnlyActions } from "@/components/layer-list";
import { anchoredPopover } from "@/components/anchored-popover";
import { renderButton } from "@/components/button";
import { renderStepper } from "@/components/stepper";
import "@/components/stepper/index.css";
import { attachScrollPersistence, saveScrollPosition } from "@/lib/scroll-persistence";
import { icon, spinner, type IconName } from "@/lib/icons";
import { saveButton, undoRedoButtons } from "@/views/edit/undo-redo";
import { withShortcut } from "@/lib/shortcuts";
import { iconButton } from "@/views/edit/toolbar-buttons";
import { reorderGrip } from "@/views/edit/piece-reorder";
import { listedPieces, renderAlterations, shownPieceName } from "@/views/edit/drawer-alterations";
import { openMenuPopover, type MenuItem } from "@/views/edit/menu-popover";
import { withoutCleanUpDraft } from "@/lib/clean-up-draft";
import { ORIGINAL_LINES_LAYER } from "@/lib/pattern-layers";
import { waitForCleanUp } from "@/views/edit/clean-up-wait";
import { showMissedSizes } from "@/views/edit/pick-sizes";
import { noSizesNote } from "@/views/edit/no-sizes";
import { closeLayerPieces, layerChoices, layerPieceMenu } from "@/views/edit/layer-pieces";
import { cleanUpBar, cleanUpNote, cleanUpRow, isCleaningUp } from "./clean-up-panel";

type DrawerTabId = "pieces" | "fabrics" | "layers";

function isDrawerTabId(value: unknown): value is DrawerTabId {
  return value === "pieces" || value === "fabrics" || value === "layers";
}

const drawerOpenByPattern = new Map<string, boolean>();
const activeTabByPattern = new Map<string, DrawerTabId>();

function resolvePatternKey(patternId?: string): string {
  return patternId || state.currentProjectId || state.currentFileName || (state.fileData as File)?.name || "default";
}

export function hydrateDrawerViewState(patternId: string, view?: { drawerOpen?: boolean; drawerTab?: string }): void {
  if (!view) return;
  if (typeof view.drawerOpen === "boolean") {
    drawerOpenByPattern.set(patternId, view.drawerOpen);
  }
  if (isDrawerTabId(view.drawerTab)) {
    activeTabByPattern.set(patternId, view.drawerTab);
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

export function loadDrawerTab(patternId?: string): DrawerTabId {
  const key = resolvePatternKey(patternId);
  const cached = activeTabByPattern.get(key);
  if (cached) return cached;

  if (isDrawerTabId(Engine.settings?.drawerActiveTab)) {
    return Engine.settings.drawerActiveTab;
  }

  return "pieces";
}

function saveDrawerTab(tab: DrawerTabId, patternId?: string): void {
  const key = resolvePatternKey(patternId);
  activeTabByPattern.set(key, tab);

  if (state.currentProjectId) {
    void import("@/lib/storage").then(({ updateProjectView }) =>
      updateProjectView(state.currentProjectId!, { drawerTab: tab }),
    );
  }

  if (Engine.settings) {
    Engine.settings.drawerActiveTab = tab;
    Engine.saveSettings();
  }
}

export function selectDrawerTab(id: DrawerTabId): void {
  if (loadDrawerTab() === id) return;
  saveDrawerTab(id);
}

export function getPatternDrawerScrollKey(patternId?: string): string {
  const name = patternId || state.currentFileName || (state.fileData as File)?.name || "default";
  return `edit-drawer-scroll:${name}`;
}

export interface DrawerActions {
  /** Redraws the drawer, rail and toolbar. */
  refresh: () => void;
  refreshCanvas: () => void;
  undo?: () => void;
  redo?: () => void;
  save?: () => void;
  isDirty?: boolean;
  /** Zooms the canvas about its middle. */
  zoomIn?: () => void;
  zoomOut?: () => void;
  selectPenTool?: () => void;
  /** Starts picking a line of each size on the canvas, for New size. */
  pickSizes?: () => void;
  /** Starts Clean up, in the Pieces tab. */
  cleanUp?: () => void;
  /** Opens or closes the drawer. */
  showDrawer?: (open: boolean) => void;
  /** Brings part of the pattern into view, clear of the drawer. */
  showRect?: (rect: paper.Rectangle) => void;
  /** Moves part of the pattern to the middle of the screen, zooming out only if it doesn't fit. */
  centreRect?: (rect: paper.Rectangle) => void;
  /** Picks a fabric on the canvas (Select, with its settings in the top bar) and shows its page. */
  pickFabric?: (id: string) => void;
}

interface DrawerTabSpec {
  id: DrawerTabId;
  label: string;
  badge?: boolean;
  actions: HTMLElement[];
  body: (HTMLElement | Node)[];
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
  return renderButton({
    variant: "ghost",
    iconOnly: true,
    className: `${row ? "edit-row-btn" : ""} ${className} ${disabled ? "disabled" : ""}`.trim(),
    icon: iconName,
    ...(plain ? { ariaLabel: title } : { title, label }),
    disabled,
    onclick: (e: Event) => {
      e.stopPropagation();
      if (!disabled) onclick(e);
    },
  });
}

function pieceLayers(): paper.Layer[] {
  return listedPieces();
}

/**
 * What a piece's row opens to: how `owner` is cut (when `cuts`), and its alterations. While an alteration
 * is made, its copy stands in for the piece, so the owner is the piece.
 */
function rowPanel(layer: paper.Layer) {
  const alter = AlterEngine.alterState;
  const altering = alter.mode !== "none" && layer.name === alter.alteredLayerName;
  const ownerName = altering ? (alter.stepPieceName ?? alter.originalLayerName ?? layer.name) : layer.name;
  const owner = altering ? (Engine.getLayoutPieces().find((l) => l.name === ownerName) ?? layer) : layer;
  const cuts = isTracedPiece(owner) || Engine.isCutPiece(owner);
  return { altering, ownerName, owner, cuts, expandable: cuts || altering || isAltered(layer) };
}

/**
 * Opens a piece's row in the list as it's selected (on the canvas, or with the arrow keys). Only going past it
 * doesn't review it, so a guess about how it's cut stays marked until its row or its dot is clicked.
 */
export function openPieceRow(layer: paper.Layer): void {
  if (isCleaningUp() || isJoiningPieces() || findPiecesState.active) return;
  const { expandable, ownerName } = rowPanel(layer);
  setOpenCuttingPiece(expandable ? ownerName : null);
}

/** The rows of pieces or fabrics in the drawer, in order. */
const listRows = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>(".edit-piece[data-list-piece], .edit-fabric-row")];

/** Does something to a row that draws the list again, then puts the focus on `to`, so the arrow keys go on from it. */
function withRowFocus(row: HTMLElement, change: () => void, to: HTMLElement = row): HTMLElement | null {
  const panel = row.closest(".edit-drawer")?.parentElement;
  const nameOf = (r: HTMLElement) => r.dataset.listPiece ?? r.dataset.fabric;
  change();
  // Its name is being typed.
  if (!panel || (document.activeElement instanceof HTMLInputElement && panel.contains(document.activeElement))) return null;
  const again = listRows(panel).find((r) => nameOf(r) === nameOf(to)) ?? null;
  again?.focus({ preventScroll: true });
  return again;
}

/** Up and Down in a list of rows: selects the row above or below. True when the key was one of them. */
function arrowToRow(e: KeyboardEvent, select: (row: HTMLElement) => void): boolean {
  if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return false;
  if ((e.target as HTMLElement).closest("input")) return false;
  e.preventDefault();
  const row = e.currentTarget as HTMLElement;
  const rows = listRows(row.closest(".edit-drawer") ?? document);
  const next = rows[rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)];
  if (!next) return true;
  const now = withRowFocus(row, () => select(next), next);
  (now?.closest(".edit-piece-open, .edit-fabric-open") ?? now)?.scrollIntoView?.({ block: "nearest" });
  return true;
}

/**
 * A piece's show/hide button. Holding it while the piece and others are showing hides the others,
 * so only this piece shows.
 */
function visibilityButton(layer: paper.Layer, visible: boolean, actions: DrawerActions): HTMLElement {
  const othersShowing = pieceLayers().some((l) => l !== layer && Engine.isLayerVisible(l));
  const canShowOnly = visible && othersShowing;
  const btn = smallButton(
    visible ? "visibility" : "visibility_off",
    canShowOnly ? t("Edit.hidePieceOrShowOnly") : visible ? t("Edit.hidePiece") : t("Edit.showPiece"),
    () => {
      Engine.setLayerVisible(layer, !visible);
      actions.refresh();
      actions.refreshCanvas();
    },
    { className: "edit-piece-visibility" },
  );
  if (!canShowOnly) return btn;

  bindHold(btn, {
    onHold: () => {
      Engine.setLayersVisible(pieceLayers().filter((l) => l !== layer && Engine.isLayerVisible(l)), false);
      actions.refreshCanvas();
    },
    onEnd: actions.refresh,
  });
  return btn;
}

/** The menu a piece's ⋮ button opens: its alterations, renaming it and deleting it. */
/** The menus that open from the drawer's buttons (a piece's ⋮, Download): one open at a time. */
const drawerMenu = anchoredPopover();

/** A button that opens a menu of `items` under it. */
function menuButton(
  iconName: IconName,
  title: string,
  menuLabel: string,
  menuClass: string,
  items: (MenuItem | "divider")[],
  opts: { label?: string; className?: string; plain?: boolean; row?: boolean },
): HTMLElement {
  const btn = smallButton(iconName, title, () => openMenuPopover(drawerMenu, btn, menuLabel, menuClass, items), opts);
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");
  return btn;
}

/** The pieces one of a piece's steps can be repeated on. */
function repeatItems(layer: paper.Layer, index: number, actions: DrawerActions): MenuItem[] {
  return AlterEngine.repeatPieces(layer).map((onto) => ({
    icon: "piece",
    label: t("Edit.repeatOn").replace("{piece}", onto.name),
    className: "edit-repeat-on",
    run: () => {
      setOpenCuttingPiece(onto.name);
      AlterEngine.repeatStep(layer, index, onto);
      actions.refresh();
      actions.refreshCanvas();
    },
  }));
}

function isAltered(layer: paper.Layer): boolean {
  return !!(layer.data?.isAlteredLayer || layer.data?.alterationRecord);
}

/** A piece's alteration items (in its ⋮ menu and the Select toolbar's Alter button): the panel of them all, and changing the ones it has. */
export function buildPieceAlterationMenuItems(layer: paper.Layer, redraw: () => void): MenuItem[] {
  // An altered piece's alterations are changed and taken off in its panel, which this opens.
  return [
    { icon: "add", label: t("Edit.addAlteration"), className: "edit-add-alteration", run: () => openAlterationPanel(layer, redraw) },
    ...(isAltered(layer)
      ? [{ icon: "edit" as const, label: t("Edit.reopenTitle"), className: "edit-alteration-reopen", run: () => openCuttingAt(layer.name) }]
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

  const items: (MenuItem | "divider")[] = [
    { icon: "edit", label: t("Common.rename"), className: "edit-piece-rename-item", run: rename },
    ...buildPieceAlterationMenuItems(layer, redraw),
    "divider",
    ...(pieceLayers().length > 1
      ? [{ icon: "visibility" as const, label: t("Edit.showOnlyThisPiece"), className: "edit-piece-show-only", run: showOnly }]
      : []),
    // Not while splitting, nor for an altered piece (its alteration couldn't be taken back).
    ...(pieceLayers().length > 1 && Engine.canJoinPiece(layer) && !findPiecesState.active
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
    {
      icon: "delete",
      label: t("Common.delete"),
      className: "edit-piece-delete",
      danger: true,
      run: () => {
        deletePieceLayer(layer, { redraw, undo: actions.undo });
      },
    },
  ];

  return menuButton("more_vert", t("Common.more"), name, "edit-piece-menu", items, { plain: true, className: "edit-piece-more" });
}

/** Clean up: off for a pattern with no lines, like a photo. */
const cleanUpButton = (actions: DrawerActions) =>
  smallButton("cleaning_services", t("Edit.cleanUpTitle"), () => actions.cleanUp?.(), { label: t("Edit.cleanUp"), className: "edit-clean-up-btn", disabled: !Engine.hasVectorLineWork() });

/** What starts renaming each piece in the list as it's now drawn, by the piece's name. */
const renameInList = new Map<string, () => void>();

/** Pieces: each piece (a layer of the pattern) to pick, show or hide, rename and delete. */
function renderPieces(actions: DrawerActions): DrawerTabSpec {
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

  /** What's picked for a new piece: the lines and texts selected, or in Points the line whose points are shown. */
  const pickedForPiece = (): paper.Item[] => {
    const items = Engine.paperScope?.project?.selectedItems.filter((i) => i.name !== "fabricBoundary" && !i.data?.isHelper) ?? [];
    const shown = Engine.settings.activeTool === "node" ? Engine.selectedPathForHandles : null;
    return items.length === 0 && shown?.isInserted() ? [shown] : items;
  };

  /**
   * Draws the list with the new piece in it, its name ready to type over. The name takes the keyboard in the
   * same tap that added the piece: iOS only shows its keyboard then.
   */
  const showNewPiece = (name: string) => {
    actions.refresh();
    actions.refreshCanvas();
    renameInList.get(name)?.();
  };

  /** A new piece, with what's picked moved into it, or blank when nothing is. */
  const addPiece = () => {
    if (!Engine.paperScope?.project) return;
    const picked = pickedForPiece();
    if (picked.length > 0) {
      const made = Engine.moveSelectionToGroup("new", largestTextInSelection(picked) ?? undefined);
      if (made) showNewPiece(made.name);
      return;
    }
    Engine.pushHistory();
    const name = Engine.nextPieceName();
    const layer = new Engine.paperScope.Layer();
    layer.name = name;
    Engine.markMadeByHand(layer);
    layer.activate();
    Engine.settings.activeLayerName = layer.name;
    Engine.saveSettings();
    showNewPiece(layer.name);
  };

  renameInList.clear();
  const layers = pieceLayers();
  const active = Engine.getActiveLayer();
  const cleaning = isCleaningUp();
  // Not while something's being done to the pieces that the list is part of.
  const canReorder = layers.length > 1 && !cleaning && !isJoiningPieces() && !findPiecesState.active && AlterEngine.alterState.mode === "none";
  /** Selects a piece and opens its row, by its name: for the arrow keys. */
  const selectByName = new Map<string, () => void>();
  const rows = layers.map((layer) => {
    const isActive = layer === active;
    const visible = Engine.isLayerVisible(layer);
    let rawName = layer.name;
    // A layer the file never named ("layer8636", or nothing) is "Pattern", "Pattern 2"…, not a number from the file.
    if (!layer.data?.isMarkings && (!rawName || /^layer\s*\d+$/i.test(rawName))) {
      rawName = Engine.uniquePieceName(t("Edit.pattern"), [layer]);
      layer.name = rawName;
    }
    const name = layer.data?.isMarkings ? t("Edit.markings") : shownPieceName(layer);
    const nameEl = el("span", { class: "edit-piece-name" }, [name]);

    const rename = () => {
      // Its panel stays open under its new name.
      drawerMenu.close();
      startRename(nameEl, renameInput(layer, name, actions, "edit-piece-rename", (was) => renameOpenCuttingPiece(was, layer.name)));
    };
    renameInList.set(layer.name, rename);
    // Double-click, or press and hold on a touch screen, to rename.
    attachNameRenameTriggers(nameEl, rename);
    // How the row was last pressed: a long touch also sends a right-click, which mustn't open the
    // menu over the name being typed.
    let pressedWith = "mouse";

    // An orange dot while cutting hasn't been reviewed yet; disappears once opened.
    const panel = rowPanel(layer);
    const { altering, ownerName, owner, cuts } = panel;
    // While cleaning up, a row opens to its sizes instead, and what's been guessed about its cutting can wait.
    const cleanUp = cleaning ? cleanUpRow(layer, actions) : null;
    const isGuessed = !cleaning && cuts && !Engine.getCutting(owner).confirmed;
    // One panel under the name holds all of a piece's details: how it's cut, and its alterations.
    const expandable = cleanUp ? cleanUp.sizes !== null : panel.expandable;
    const isOpen = cleanUp ? !!cleanUp.sizes?.isOpen : expandable && getOpenCuttingPiece()?.name === ownerName;
    // Opened, it's scrolled into view whole; closed, the row stays.
    const toggleCutting = () => {
      if (isOpen) {
        setOpenCuttingPiece(null);
        actions.refresh();
        actions.refreshCanvas();
      } else {
        openCuttingAt(ownerName);
      }
    };
    const guessedBadge = isGuessed
      ? el("button", {
          type: "button",
          class: "edit-piece-guessed",
          title: t("Edit.cuttingGuessed"),
          "aria-label": t("Edit.cuttingGuessed"),
          onclick: (e: Event) => {
            e.stopPropagation();
            // Open already or not, it's reviewed now.
            openCuttingAt(ownerName);
          },
        }, [el("span", { class: "edit-attention-dot", "aria-hidden": "true" })])
      : null;
    const labelEl = el("span", { class: "edit-piece-label" }, [nameEl, ...(guessedBadge ? [guessedBadge] : []), ...(cleanUp?.dot ?? [])]);

    /** In Select, the piece is picked, to move or turn. */
    const selectPiece = () => {
      layer.activate();
      Engine.settings.activeLayerName = layer.name;
      if (Engine.settings.activeTool === "select") {
        Engine.paperScope?.project.deselectAll();
        Engine.setPickedPath(null);
        Engine.setSelectedCopy(null);
        Engine.setSelectedFabric(null);
        Engine.setPiecePicked(visible);
        Engine.updateLayoutSelectionBoxes();
      }
      Engine.saveSettings();
    };
    selectByName.set(layer.name, () => {
      // While joining or cleaning up, the arrows only go from row to row.
      if (isJoiningPieces() || cleanUp) return;
      selectPiece();
      openPieceRow(layer);
      actions.refresh();
      actions.refreshCanvas();
    });
    const pressRow = (e: MouseEvent) => {
      // Picking pieces to join: a tap picks this one, or lets it go.
      if (isJoiningPieces()) {
        toggleJoinPiece(layer);
        actions.refresh();
        actions.refreshCanvas();
        return;
      }
      if (cleanUp) {
        if (e.detail < 2) cleanUp.sizes?.toggle();
        return;
      }
      // A tap on a cuttable row opens or closes its cutting editor. Not the second tap of a double-click, which renames.
      const cutting = expandable && e.detail < 2;
      const pickWhole = Engine.settings.activeTool === "select" && visible;
      if (layer === Engine.getActiveLayer() && (!pickWhole || Engine.isPiecePicked())) {
        if (cutting) toggleCutting();
        return;
      }
      selectPiece();
      if (cutting && !isOpen) {
        openCuttingAt(ownerName);
        return;
      }
      actions.refresh();
      actions.refreshCanvas();
    };

    const row = el("div", {
      "data-list-piece": layer.name,
      class: `menu-item edit-piece ${canReorder ? "has-grip" : ""} ${isActive ? "active" : ""} ${visible ? "" : "is-hidden"} ${isPickedToJoin(layer) ? "is-join-picked" : ""}`.trim(),
      role: "button",
      tabindex: "0",
      "aria-pressed": String(isActive),
      ...(expandable ? { "aria-expanded": String(isOpen) } : {}),
      onclick: (e: MouseEvent) => {
        withRowFocus(e.currentTarget as HTMLElement, () => pressRow(e));
      },
      onkeydown: (e: KeyboardEvent) => {
        if (arrowToRow(e, (next) => selectByName.get(next.dataset.listPiece ?? "")?.())) return;
        if (e.key === "Enter" || e.key === " ") {
          // Not on a button in the row: that's pressed instead. Nor after a click, when the key is for the pattern.
          if (e.target !== e.currentTarget || !pressesControl(e)) return;
          e.preventDefault();
          (e.currentTarget as HTMLElement).click();
        } else if (e.key === "F2") {
          e.preventDefault();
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
      ...(canReorder ? [reorderGrip(layer, name, actions)] : []),
      labelEl,
      visibilityButton(layer, visible, actions),
      pieceMenuButton(layer, name, rename, actions),
    ]);
    if (cleanUp) return cleanUp.under.length > 0 ? el("div", { class: isOpen ? "edit-piece-open" : "" }, [row, ...cleanUp.under]) : row;
    // Opened under the row, in one panel: its cutting, then its alterations.
    if (!isOpen) return row;
    const steps = renderAlterations(layer, actions, () =>
      openAlterationPanel(layer, () => {
        actions.refresh();
        actions.refreshCanvas();
      }), (button, index) => openMenuPopover(drawerMenu, button, t("Edit.repeatStep"), "edit-piece-menu", repeatItems(layer, index, actions)));
    // Its cutting waits, greyed, while an alteration is made: the copy being altered has its own lines.
    const cutting = isOpen && cuts ? renderCuttingEditor(owner, actions) : null;
    if (cutting && altering) {
      cutting.setAttribute("inert", "");
      cutting.classList.add("is-locked");
    }
    const under = [...(cutting ? [cutting] : []), ...(steps ? [steps] : [])];
    return under.length ? el("div", { class: "edit-piece-open", "data-list-piece": layer.name }, [row, ...under]) : row;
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
  const splitBtn = smallButton(
    "auto_fix_high",
    t("Edit.findPiecesTitle"),
    () => (findPiecesState.active ? closeFindPiecesWizard(actions) : openFindPiecesWizard(actions)),
    { label: t("Edit.split"), className: findPiecesState.active ? "active" : "" },
  );
  splitBtn.setAttribute("aria-pressed", String(findPiecesState.active));

  return {
    id: "pieces",
    label: t("Edit.pieces"),
    actions: cleaning ? cleanUpBar(actions) : [
      splitBtn,
      cleanUpButton(actions),
      smallButton("add_piece", t("Edit.addPieceTitle"), addPiece, { label: t("Edit.addPieceLabel") }),
      smallButton("file_plus", t("Edit.importSvg"), () => fileInput.click(), { label: t("Edit.addSvg") }),
      ...(allLayers.length > 0
        ? [
            smallButton(
              allVisible ? "visibility" : "visibility_off",
              allVisible ? t("Common.hideAll") : t("Common.showAll"),
              toggleAllPieces,
              { label: allVisible ? t("Common.hideAll") : t("Common.showAll"), className: "edit-drawer-action-trailing" },
            ),
          ]
        : []),
    ],
    body: [
      ...(bannerOrWizard && !cleaning ? [bannerOrWizard] : []),
      ...cleanUpNote(),
      el("div", { class: `edit-pieces ${cleaning ? "is-cleaning-up" : ""}`.trim() }, rows.length ? rows : [el("p", { class: "edit-drawer-empty" }, [t("Edit.noPieces")])]),
      fileInput,
    ],
  };
}

/**
 * The pattern's layers (sizes, views): shown or hidden across every piece. Only for a pattern
 * that has them.
 */
/** A fabric's options (Nap, Folded, the gap), and the menu showing them while it's open. */
const fabricOptionsMenu = anchoredPopover();
let fabricOptionsEl: HTMLElement | null = null;
let fabricOptionsId: string | null = null;
/** The fabric currently laying out pieces (shows a spinner on its Fit button). */
let autofittingFabricId: string | null = null;

function fabricShort(fab: Fabric, summary: { moreLength: number }): string {
  const needed = fab.length + summary.moreLength;
  return t("Edit.fabricShort")
    .replace("{more}", Engine.formatFabricLength(summary.moreLength, "up", fab))
    .replace("{needed}", Engine.formatFabricLength(needed, "up", fab));
}

function setFabricSizeLabel(sizeEl: HTMLElement, fab: Fabric): void {
  const missing = !(fab.width > 0);
  sizeEl.classList.toggle("is-missing-width", missing);
  if (missing) {
    sizeEl.replaceChildren(el("span", { class: "edit-attention-dot", "aria-hidden": "true" }), t("Edit.fabricNoSize"));
  } else {
    sizeEl.replaceChildren(sizeText(fab));
  }
}

function syncFabricsTabBadge(drawerRoot: ParentNode | null): void {
  const tabBtn = drawerRoot?.querySelector<HTMLElement>('.edit-drawer-tab[data-tab="fabrics"]');
  if (!tabBtn) return;
  const needsWidth = Engine.settings.fabrics.some((f) => !(f.width > 0));
  const existing = tabBtn.querySelector(".edit-drawer-tab-badge");
  if (needsWidth && !existing) {
    tabBtn.appendChild(el("span", { class: "edit-attention-dot edit-drawer-tab-badge", "aria-hidden": "true" }));
  } else if (!needsWidth && existing) {
    existing.remove();
  }
}

function renderFabricControls(fab: Fabric, sizeEl: HTMLElement, actions: DrawerActions): HTMLElement {
  const unit: "in" | "cm" = fab.unit === "cm" ? "cm" : "in";
  const change = (fn: () => void) => {
    Engine.pushHistory();
    fn();
    Engine.saveSettings();
    actions.refresh();
    actions.refreshCanvas();
  };
  const units = Engine.getFabricUnits(fab);
  const toggleUnit = () => change(() => Engine.setFabricUnit("width", unit === "in" ? "cm" : "in"));
  const STEP: Record<Engine.FabricUnit, number> = { in: 1, yd: 0.125, cm: 5, m: 0.1 };
  const SIZE_FIELDS = {
    width: { ariaKey: "Edit.fabricWidth", unit: units.width },
    length: { ariaKey: "Edit.fabricLength", unit: units.length },
    gap: { ariaKey: "Edit.fabricGapLabel", unit },
  } as const;

  let showingFull = fab.width > 0;
  const restEl = el("div", { class: "edit-fabric-rest" });

  const size = (which: keyof typeof SIZE_FIELDS) => {
    const field = SIZE_FIELDS[which];
    const shownIn: Engine.FabricUnit = field.unit;
    const value = Engine.toFabricUnit(fab[which] || 0, shownIn);
    let typingHistoryPushed = false;
    const stepper = renderStepper(
      value,
      0,
      null,
      (val, typing) => {
        if (!typingHistoryPushed) {
          Engine.pushHistory();
          typingHistoryPushed = typing;
        } else if (!typing) {
          typingHistoryPushed = false;
        }
        fab[which] = Engine.fromFabricUnit(val, shownIn);
        // Typed, so it's kept as it is from now on.
        if (which === "length") delete fab.autoLength;
        setFabricSizeLabel(sizeEl, fab);
        if (which === "width") {
          syncFabricsTabBadge(sizeEl.closest(".edit-drawer"));
          if (showingFull !== fab.width > 0) {
            showingFull = fab.width > 0;
            renderRest(showingFull);
          }
        }
        Engine.saveSettings();
        if (!typing) Engine.commitHistory();
        actions.refreshCanvas();
      },
      which === "gap" ? (unit === "cm" ? 0.25 : 0.125) : STEP[shownIn],
      false,
      (v) => Engine.formatFabricSize(v, shownIn),
      which === "gap"
        ? { unit, onToggleUnit: toggleUnit, prefix: t("Edit.gap") }
        : {
            unit: shownIn,
            unitChoices: Engine.FABRIC_UNITS,
            unitLabel: t("Common.unit"),
            onUnitChange: (next) => change(() => Engine.setFabricUnit(which, next as Engine.FabricUnit)),
            prefix: t(which === "width" ? "Edit.width" : "Edit.length"),
          },
    );
    stepper.querySelector("input")?.setAttribute("aria-label", t(field.ariaKey));
    stepper.querySelector<HTMLElement>(".stepper-prefix")?.setAttribute("title", t(field.ariaKey));
    return stepper;
  };

  const isBusy = autofittingFabricId === fab.id;
  const autofitButton = renderButton({
    variant: "primary",
    className: `edit-autofit ${isBusy ? "is-busy" : ""}`.trim(),
    icon: isBusy ? spinner({ class: "spinner" }) : "auto_awesome_mosaic",
    text: t(isBusy ? "Edit.autofitting" : "Edit.autofit"),
    disabled: isBusy,
    onclick: () => void fit(),
  });
  if (isBusy) autofitButton.setAttribute("aria-busy", "true");

  const fit = async () => {
    if (autofittingFabricId) return;
    autofittingFabricId = fab.id;
    autofitButton.disabled = true;
    autofitButton.setAttribute("aria-busy", "true");
    autofitButton.classList.add("is-busy");
    autofitButton.replaceChildren(spinner({ class: "spinner" }), t("Edit.autofitting"));
    // Yield two frames so the browser paints the spinner and "Fitting…" before synchronous layout runs.
    await new Promise<void>((resolve) => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      else window.setTimeout(resolve, 0);
    });
    let res: ReturnType<typeof Engine.autofitPieces>;
    try {
      Engine.pushHistory();
      res = Engine.autofitPieces();
      Engine.saveSettings();
    } finally {
      autofittingFabricId = null;
    }
    actions.refresh();
    actions.refreshCanvas();
    const notOnFold = res.notOnFoldNames?.length ? ` ${t("Edit.autofitNotOnFold").replace("{names}", res.notOnFoldNames.join(", "))}` : "";
    const done = res.unplacedNames.length > 0
      ? t("Edit.autofitPartial").replace("{n}", String(res.placedCount)).replace("{names}", res.unplacedNames.join(", "))
      : t(res.placedCount === 1 ? "Edit.autofitDoneOne" : "Edit.autofitDone")
          .replace("{n}", String(res.placedCount))
          .replace("{length}", Engine.formatFabricLength(res.usedLengthPx / (Engine.getFabricArea()?.ppi ?? 96), "up", fab));
    const short = Engine.getLayoutSummary(fab);
    const more = short && short.moreLength > 0 ? ` ${fabricShort(fab, short)}` : "";
    showToast(done + more + notOnFold, more ? 6000 : undefined);
  };

  // Nap, Folded and the gap, behind one button: they're set once for a fabric.
  const fillOptions = (menu: HTMLElement) => menu.replaceChildren(
    renderButton({
      variant: "ghost",
      className: "edit-fabric-nap",
      icon: "south",
      text: t("Edit.nap"),
      active: !!fab.nap,
      title: t("Edit.napTitle"),
      onclick: () => change(() => {
        fab.nap = !fab.nap;
      }),
    }),
    renderButton({
      variant: "ghost",
      className: "edit-fabric-folded",
      icon: "folded",
      text: t("Edit.folded"),
      active: !!fab.folded,
      title: t("Edit.foldedTitle"),
      onclick: () => change(() => {
        Engine.setFabricFolded(fab, !fab.folded);
      }),
    }),
    size("gap"),
  );
  // Drawn again after a change: what's open shows the fabric as it is now.
  if (fabricOptionsMenu.isOpen() && fabricOptionsEl && fabricOptionsId === fab.id) fillOptions(fabricOptionsEl);
  const optionsButton = renderButton({
    variant: "ghost",
    className: `edit-fabric-options ${fab.nap || fab.folded ? "has-set" : ""}`.trim(),
    icon: "tune",
    title: t("Edit.fabricOptionsTitle"),
    label: "",
    ariaLabel: t("Common.options"),
    onclick: () => {
      if (fabricOptionsMenu.isOpen() && fabricOptionsId === fab.id) {
        fabricOptionsMenu.close();
        return;
      }
      const menu = el("div", { class: "dropdown-menu edit-fabric-options-menu", role: "dialog", "aria-label": t("Common.options") });
      fabricOptionsEl = menu;
      fabricOptionsId = fab.id;
      fillOptions(menu);
      fabricOptionsMenu.show(menu, optionsButton, () => {
        fabricOptionsEl = null;
        fabricOptionsId = null;
      });
    },
  });
  optionsButton.setAttribute("aria-haspopup", "dialog");

  const renderRest = (full: boolean) => {
    if (!full) {
      if (fabricOptionsMenu.isOpen() && fabricOptionsId === fab.id) fabricOptionsMenu.close();
      restEl.replaceChildren(el("p", { class: "edit-fabric-hint" }, [t("Edit.setFabricWidth")]));
      return;
    }
    const restChildren: HTMLElement[] = [size("length")];
    // Pieces on this fabric whose cutting is a guess (dashed on the fabric): a tap opens the first.
    const guessed = Engine.getGuessedPieceNames(fab.id);
    if (guessed.length > 0) {
      const guessBtn = renderButton({
        variant: "ghost",
        className: "edit-fabric-guesses",
        icon: el("span", { class: "edit-attention-dot", "aria-hidden": "true" }),
        text: tCount("Edit.guessedCutting", guessed.length),
        onclick: () => openCuttingAt(guessed[0]),
      });
      restChildren.push(guessBtn);
    }
    restChildren.push(
      el("div", { class: "edit-fabric-actions" }, [
        optionsButton,
        autofitButton,
      ]),
    );
    restEl.replaceChildren(...restChildren);
  };

  // The width first: nothing can be laid out without it. Empty, not 0, until it's set.
  const width = size("width");
  if (!showingFull) {
    const input = width.querySelector<HTMLInputElement>("input");
    if (input) input.value = "";
  }
  renderRest(showingFull);

  return el("div", { class: "edit-fabric-controls", role: "group", "aria-label": Engine.fabricName(fab.id) }, [width, restEl]);
}

let lastFabricNameClick: { id: string; at: number } | null = null;

/**
 * The fabrics: one row each (its name and size), which picks it and expands its controls under it.
 * The header adds a fabric and shows or hides them all (hidden while tracing, say).
 */
function renderFabrics(actions: DrawerActions): DrawerTabSpec {
  const shown = Engine.settings.showFabrics !== false;
  const fabrics = Engine.settings.fabrics;
  const picked = Engine.getSelectedFabric()?.id;
  if (fabricOptionsMenu.isOpen() && (!picked || fabricOptionsId !== picked || !fabrics.some((f) => f.id === picked))) {
    fabricOptionsMenu.close();
  }
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const rows = fabrics.map((fabric) => {
    const isPicked = fabric.id === picked;
    const sizeEl = el("span", { class: "edit-fabric-row-size" });
    setFabricSizeLabel(sizeEl, fabric);
    const currentName = Engine.fabricName(fabric.id);
    const nameEl = el("span", { class: "edit-fabric-row-name" }, [currentName]);

    const rename = () => {
      if (!nameEl.isConnected) return;
      drawerMenu.close();
      fabricOptionsMenu.close();
      startRename(nameEl, fabricRenameInput(fabric, Engine.fabricName(fabric.id), actions, "edit-piece-rename"));
    };

    let held = false;
    attachNameRenameTriggers(nameEl, rename, {
      onDblClick: () => {
        lastFabricNameClick = null;
      },
      onHeldChange: (val) => {
        held = val;
      },
    });

    let pressedWith = "mouse";
    const fabricMenuBtn = menuButton(
      "more_vert",
      t("Common.more"),
      currentName,
      "edit-piece-menu edit-fabric-menu",
      [{ icon: "edit", label: t("Common.rename"), className: "edit-fabric-rename-item", run: rename }],
      { plain: true, className: "edit-fabric-more" },
    );

    const row = el("div", {
      role: "button",
      tabindex: "0",
      class: `menu-item edit-fabric-row ${isPicked ? "active" : ""}`.trim(),
      "data-fabric": fabric.id,
      "aria-expanded": String(isPicked),
      onclick: (e: MouseEvent) => {
        if (held) {
          held = false;
          return;
        }
        if ((e.target as HTMLElement).closest("input")) return;
        if ((e.target as HTMLElement).closest(".edit-fabric-row-name")) {
          const now = Date.now();
          if (e.detail >= 2 || (lastFabricNameClick?.id === fabric.id && now - lastFabricNameClick.at < 400)) {
            lastFabricNameClick = null;
            rename();
            return;
          }
          lastFabricNameClick = { id: fabric.id, at: now };
        } else {
          lastFabricNameClick = null;
        }
        withRowFocus(e.currentTarget as HTMLElement, () => actions.pickFabric?.(fabric.id));
      },
      onkeydown: (e: KeyboardEvent) => {
        if ((e.target as HTMLElement).closest("input")) return;
        if (arrowToRow(e, (next) => actions.pickFabric?.(next.dataset.fabric!))) return;
        if (e.key === "Enter" || e.key === " ") {
          if (e.target !== e.currentTarget || !pressesControl(e)) return;
          e.preventDefault();
          (e.currentTarget as HTMLElement).click();
        } else if (e.key === "F2") {
          e.preventDefault();
          rename();
        }
      },
      onpointerdown: (e: PointerEvent) => {
        pressedWith = e.pointerType;
      },
      oncontextmenu: (e: MouseEvent) => {
        if ((e.target as HTMLElement).closest("input")) return;
        e.preventDefault();
        if (pressedWith !== "mouse") return;
        (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".edit-fabric-more")?.click();
      },
    }, [
      nameEl,
      sizeEl,
      fabricMenuBtn,
      icon("expand_more", { class: "edit-row-chevron" }),
    ]);
    return isPicked ? el("div", { class: "edit-fabric-open" }, [row, renderFabricControls(fabric, sizeEl, actions)]) : row;
  });
  const addNewFabric = () => {
    Engine.pushHistory();
    const fab = Engine.addFabric();
    fab.added = true;
    Engine.saveSettings();
    if (actions.pickFabric) {
      actions.pickFabric(fab.id);
    } else {
      Engine.setSelectedFabric(fab.id);
      redraw();
    }
  };
  const extra = [
    smallButton("add", t("Edit.addFabric"), addNewFabric, { label: t("Edit.addFabric"), className: "edit-fabrics-add", row: false }),
    smallButton(shown ? "visibility" : "visibility_off", shown ? t("Edit.hideFabricsTitle") : t("Edit.showFabricsTitle"), () => {
      Engine.settings.showFabrics = !shown;
      Engine.syncLayoutCopies();
      Engine.saveSettings();
      redraw();
    }, { label: shown ? t("Edit.hideFabrics") : t("Edit.showFabrics"), className: "edit-fabrics-shown edit-drawer-action-trailing", row: false }),
  ];
  return {
    id: "fabrics",
    label: t("Edit.fabrics"),
    badge: fabrics.some((f) => !(f.width > 0)),
    actions: extra,
    body: rows,
  };
}

/**
 * New size, in the Layers tab: a menu of the sizes that can be graded from the pattern's (see
 * `newSizeChoices`). Picking one draws it in every piece, on a layer of its own. Without sizes to
 * grade from, it starts picking them by their lines (pick-sizes.ts).
 */
function newSizeButton(actions: DrawerActions): HTMLElement[] {
  const choices = Engine.newSizeChoices();
  // No sizes found: a line of each is picked on the pattern first.
  if (choices.length === 0) {
    return [smallButton("add", t("Edit.newSizeTitle"), () => actions.pickSizes?.(), { label: t("Edit.newSize"), className: "edit-new-size-btn", row: false })];
  }
  // Sizes told apart by line style can be found wrong: they're picked by hand instead. Once they have layers, ones that were missed can be added.
  const pickLabel = () => (Engine.styleSizeNames().length > 0 ? t("Edit.changeSizes") : Engine.canAddMissedSizes() ? t("Edit.addMissedSize") : null);
  const add = (size: Engine.NewSize) => {
    if (waitForCleanUp()) return;
    const missed = Engine.missedForSize(size);
    if (missed.length > 0) {
      showMissedSizes(missed);
      actions.refreshCanvas();
      const pick = pickLabel();
      showToast(t("Edit.sizeNotGradedMissed").replace("{size}", size.name), { durationMs: 10000, ...(pick && actions.pickSizes ? { action: { label: pick, onClick: () => actions.pickSizes?.() } } : {}) });
      return;
    }
    Engine.pushHistory();
    const [a, b] = Engine.gradedFrom(size);
    const { graded, failed } = Engine.addGradedSize(size);
    Engine.syncLayoutCopies();
    Engine.saveSettings();
    actions.refresh();
    actions.refreshCanvas();
    const sizes = t("Edit.sizesAnd").replace("{a}", a).replace("{b}", b);
    const said = [
      ...(graded > 0 ? [tCount("Edit.sizeGraded", graded).replace("{size}", size.name)] : failed.length === 0 ? [t("Edit.sizeNotGradedAny").replace("{size}", size.name)] : []),
      ...(failed.length > 0 ? [t("Edit.sizeNotGraded").replace("{pieces}", failed.join(", ")).replace("{sizes}", sizes)] : []),
    ].join(" ");
    const unmatched = failed.length > 0 || graded === 0;
    // Outlines drawn again as one line each often match up after all.
    const offer = unmatched && actions.cleanUp && Engine.worthCleaningUp();
    showToast(said, { durationMs: unmatched ? 10000 : 3000, ...(offer ? { action: { label: t("Edit.cleanUpOffer"), onClick: () => actions.cleanUp?.() } } : {}) });
  };
  return [menuButton("add", t("Edit.newSizeTitle"), t("Edit.newSize"), "edit-new-size-menu",
    [
      ...choices.map((size) => ({ icon: "add" as const, label: size.name, className: "edit-new-size", run: () => add(size) })),
      ...[pickLabel()].flatMap((label) => (label ? ["divider" as const, { icon: "edit" as const, label, className: "edit-change-sizes", run: () => actions.pickSizes?.() }] : [])),
    ],
    { label: t("Edit.newSize"), className: "edit-new-size-btn", row: false })];
}

/**
 * Layers, in the drawer: the pattern's layers, and its sizes told apart by line style (as if each
 * were a layer: hiding one first gives them layers), to show and hide on every piece or on the one
 * picked in the menu, and New size. A pattern with neither says so.
 */
function renderLayers(actions: DrawerActions): DrawerTabSpec {
  // The sizes by line style, shown with the layers until they have layers of their own.
  let bySize: Layer[] = Engine.styleSizeNames().map((name) => ({ id: `size-style-${name}`, name, visible: true }));
  if ((Engine.settings.patternLayers || []).length === 0 && bySize.length === 0) {
    // Why is only worked out while the tab is open.
    return { id: "layers", label: t("Core.layers"), actions: newSizeButton(actions), body: loadDrawerTab() === "layers" ? [noSizesNote(actions.cleanUp)] : [el("p", { class: "edit-drawer-layers edit-drawer-hint" }, [t("Edit.noSizes")])] };
  }
  /** Shows the layers as they're now chosen, on the pattern. */
  const showChosen = () => {
    Engine.showPatternLayers();
    Engine.saveSettings();
    // Not a step, but saved with the pattern (the project view shows it).
    Engine.markChanged();
  };
  const changed = () => {
    showChosen();
    actions.refresh();
    actions.refreshCanvas();
  };
  // Pieces are only looked through while the tab is open.
  if (loadDrawerTab() !== "layers") closeLayerPieces();
  const menu = loadDrawerTab() === "layers"
    ? layerPieceMenu({ pattern: resolvePatternKey(), bySize: bySize.length > 0, pick: actions.refresh, changed })
    : null;
  /** The layers and sizes as the piece picked shows them. */
  const items = (): Layer[] => [...layerChoices.items(), ...bySize];
  const setShown = (names: string[], visible: boolean) => {
    // A size by line style hidden: the sizes get layers first (a step).
    if (!visible && bySize.some((l) => names.includes(l.name))) {
      Engine.pushHistory();
      Engine.giveStyleSizesLayers();
      Engine.syncLayoutCopies();
      bySize = [];
    }
    layerChoices.setShown(layerChoices.items().filter((l) => names.includes(l.name)).map((l) => l.id), visible);
  };
  // The old outlines are turned on by themselves, not with the pattern's own layers.
  const allVisible = items().every((l) => l.visible !== false || l.id === ORIGINAL_LINES_LAYER);
  const toggleAllLayers = () => {
    setShown(items().filter((l) => allVisible || l.id !== ORIGINAL_LINES_LAYER).map((l) => l.name), !allVisible);
    changed();
  };
  /** The names of the sizes a held one is shown in place of: none if it isn't a size. */
  const otherSizes = (name: string): string[] => {
    if (bySize.some((l) => l.name === name)) return bySize.filter((l) => l.name !== name).map((l) => l.name);
    const ids = layerChoices.sizesNamed(name)?.others ?? [];
    return layerChoices.items().filter((l) => ids.includes(l.id)).map((l) => l.name);
  };
  /** As in Project: holding a size shows it in place of the other sizes, and leaves the other layers as they are. */
  const showOnly: ShowOnlyActions = {
    can: ({ name }) => otherSizes(name).length > 0,
    show: ({ name }) => {
      const others = otherSizes(name);
      setShown([name], true);
      setShown(others, false);
      showChosen();
      actions.refreshCanvas();
    },
    done: actions.refresh,
  };
  // Show all / Hide all is in the tab's action bar, not again above the sizes.
  const list = createLayerList(items, changed, undefined, { showToggleAll: false, setVisible: (l, visible) => setShown([l.name], visible), showOnly });
  return {
    id: "layers",
    label: t("Core.layers"),
    actions: [
      ...newSizeButton(actions),
      smallButton(
        allVisible ? "visibility" : "visibility_off",
        allVisible ? t("Common.hideAll") : t("Common.showAll"),
        toggleAllLayers,
        { label: allVisible ? t("Common.hideAll") : t("Common.showAll"), className: "edit-drawer-action-trailing" },
      ),
    ],
    body: [el("div", { class: "edit-drawer-layers" }, [...(menu ? [menu] : []), list.container])],
  };
}

/** Zoom out and in, at the left of the drawer's header: they act on the canvas, not the drawer. */
function zoomButtons(actions: DrawerActions): HTMLElement[] {
  const button = (name: "zoomOut" | "zoomIn") => {
    const label = t(name === "zoomIn" ? "Shortcuts.zoomIn" : "Header.zoomOut");
    return renderButton({
      variant: "ghost",
      iconOnly: true,
      className: `btn-edit-${name === "zoomIn" ? "zoom-in" : "zoom-out"}`,
      icon: name === "zoomIn" ? "zoom_in" : "zoom_out",
      title: withShortcut(label, name),
      label,
      onclick: (e: Event) => {
        e.stopPropagation();
        actions[name]?.();
      },
    });
  };
  return [button("zoomOut"), button("zoomIn")];
}

/**
 * The drawer. `open` is whether its Pieces button says it's open. `headerOnly` leaves out everything
 * under the header, which a closed drawer doesn't show.
 */
export function renderEditDrawer(actions: DrawerActions, options: { animate?: boolean; open?: boolean; headerOnly?: boolean } = {}): HTMLElement {
  const { animate = true, open = true, headerOnly = false } = options;
  return el("aside", {
    class: `edit-drawer${animate ? "" : " drawer-no-animate"}`,
    "aria-label": t("Edit.pieces"),
  }, [
    drawerHeader(actions, open),
    ...(headerOnly ? [] : [...drawerTabs(actions), dragGrip("bottom")]),
  ]);
}

/** The bar along the top of the drawer, there whether it's open or closed. */
function drawerHeader(actions: DrawerActions, open: boolean): HTMLElement {
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const pieces = iconButton({
    icon: "view_sidebar",
    title: t("Edit.pieces"),
    label: t("Edit.pieces"),
    className: "btn-edit-drawer",
    active: open,
    onclick: () => actions.showDrawer?.(!open),
  });
  pieces.setAttribute("aria-expanded", String(open));
  return el("div", { class: "edit-drawer-header" }, [
    dragGrip("top"),
    ...(actions.zoomIn && actions.zoomOut
      ? [el("div", { class: "edit-drawer-header-zoom" }, zoomButtons(actions))]
      : []),
    el("div", { class: "edit-drawer-header-actions" }, [
      ...undoRedoButtons(
        () => (actions.undo ? actions.undo() : Engine.undo() && redraw()),
        () => (actions.redo ? actions.redo() : Engine.redo() && redraw()),
      ),
      saveButton(() => actions.save?.(), !!actions.isDirty),
      pieces,
    ]),
  ]);
}

/** What's under the drawer's header: its tabs, and the one that's showing. */
function drawerTabs(actions: DrawerActions): HTMLElement[] {
  const piecesTab = renderPieces(actions);
  const fabricsTab = renderFabrics(actions);
  const layersTab = renderLayers(actions);
  const tabs: DrawerTabSpec[] = [piecesTab, fabricsTab, layersTab];

  const savedTab = loadDrawerTab();
  let currentTabId: DrawerTabId = tabs.some((tab) => tab.id === savedTab) ? savedTab : "pieces";
  const initialTab = tabs.find((tab) => tab.id === currentTabId) ?? piecesTab;

  const actionsBarEl = el("div", { class: "edit-drawer-tab-actions" }, initialTab.actions);
  const contentEl = el("div", { class: "sidebar-content edit-drawer-content" }, initialTab.body);
  const scrollKey = getPatternDrawerScrollKey();
  attachScrollPersistence(contentEl, scrollKey, "y");

  const panelEl = el("div", {
    id: "edit-drawer-tabpanel",
    class: "edit-drawer-panel",
    role: "tabpanel",
    "aria-labelledby": `edit-drawer-tab-${initialTab.id}`,
    "data-tab": initialTab.id,
  }, [actionsBarEl, contentEl]);

  const tabButtons: HTMLButtonElement[] = [];
  const switchTab = (tab: DrawerTabSpec) => {
    if (tab.id === currentTabId) return;
    currentTabId = tab.id;
    saveDrawerTab(tab.id);
    for (const btn of tabButtons) {
      const selected = btn.dataset.tab === tab.id;
      btn.classList.toggle("active", selected);
      btn.setAttribute("aria-selected", String(selected));
    }
    panelEl.setAttribute("aria-labelledby", `edit-drawer-tab-${tab.id}`);
    panelEl.setAttribute("data-tab", tab.id);
    actionsBarEl.replaceChildren(...tab.actions);
    contentEl.replaceChildren(...tab.body);
    contentEl.scrollTop = 0;
    saveScrollPosition(scrollKey, 0, 0);
    actions.refresh();
  };

  tabs.forEach((tab, idx) => {
    const isActive = tab.id === currentTabId;
    const btn = el("button", {
      type: "button",
      role: "tab",
      id: `edit-drawer-tab-${tab.id}`,
      class: `edit-drawer-tab ${isActive ? "active" : ""}`.trim(),
      "data-tab": tab.id,
      "aria-selected": String(isActive),
      "aria-controls": "edit-drawer-tabpanel",
      onclick: () => switchTab(tab),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        switchTab(tabs[nextIdx]);
        tabButtons[nextIdx]?.focus();
      },
    }, [
      el("span", { class: "edit-drawer-tab-label" }, [tab.label]),
      ...(tab.badge ? [el("span", { class: "edit-attention-dot edit-drawer-tab-badge", "aria-hidden": "true" })] : []),
    ]) as HTMLButtonElement;
    tabButtons.push(btn);
  });

  const tabsEl = el("div", {
    class: "edit-drawer-tabs",
    role: "tablist",
    "aria-label": t("Edit.pieces"),
  }, tabButtons);

  return [tabsEl, panelEl];
}

/**
 * A small sideways grip at the top left or bottom left corner of the drawer. It's what moves it,
 * and one of the two always stays on screen, so it can be pulled back.
 */
function dragGrip(end: "top" | "bottom"): HTMLElement {
  return el(
    "span",
    {
      class: `floating-drag-handle floating-drag-handle-vertical edit-drawer-grip edit-drawer-grip-${end}`,
      title: end === "top" ? t("Common.dragToMoveOrCollapse") : t("Common.dragToMove"),
      "aria-hidden": "true",
    },
    [el("span", { class: "floating-drag-pill" })],
  );
}

/** Adds an SVG file as a new piece, at its own size. */
async function importSvgAsPiece(file: File): Promise<void> {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  const svgText = withoutCleanUpDraft(await file.text());
  const { svg: prepared, wPx, hPx, viewBoxStr, layers } = Engine.prepareSvgForPaperImport(svgText, Engine.settings.patternLayers, { cleanUp: true });
  Engine.settings.patternLayers = layers;
  const { inlineStyles } = await import("@/worker/svg-processor");
  const finalSvg = inlineStyles(prepared);
  Engine.pushHistory();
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
        const { scale, vb } = Engine.scaleImportedSvg(item, scope, { wPx, hPx, viewBoxStr });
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
        Engine.restoreHiddenDrawnLines(item);
        const createdLayers = Engine.unpackImportedSvgLayers(item, file.name);
        Engine.moveAlterationsWithImport(createdLayers, vb, scale);
        Engine.applyBlendModeToLayers(createdLayers, "multiply");
        Engine.showPatternLayers();
        Engine.saveSettings();
        scope.view.update();
        resolve();
      },
      onError: (err: unknown) => reject(err),
    });
  });
}
