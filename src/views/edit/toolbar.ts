/**
 * The edit view's rail and top toolbar, in the project view's style: the tools on the rail
 * (filled while on), the tool's options along the top, the unique-to-edit panel in a drawer from
 * the right (src/views/edit/drawer.ts).
 */
import { state } from "@/state";
import { el, showToast } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { canDeleteForTool, deleteForTool } from "@/views/edit/delete";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import { renderSegmentedControl } from "@/components/segmented-control";
import { withShortcut, type ShortcutId } from "@/lib/shortcuts";
import "@/components/toolbar/index.css";
import "@/components/stepper/index.css";
import { icon, type IconName } from "@/lib/icons";
import { warningIcon } from "@/components/icons";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { renderSelectionChip } from "@/components/selection-chip";
import { fabricName } from "@/views/edit/check-pieces";
import { saveButton, undoRedoButtons } from "@/views/edit/undo-redo";
import { anchoredPopover } from "@/components/anchored-popover";
import { buildPieceAlterationMenuItems, openMenuPopover } from "@/views/edit/drawer";
import {
  applyFindPiecesWizard,
  canApplyFindPiecesWizard,
  closeFindPiecesWizard,
  isFindPiecesWizardActive,
} from "@/views/edit/find-pieces";

type Tool = Engine.EditSettings["activeTool"];
type SelectMode = "pointer" | "lasso";
/** The pattern tools with options along the top: seam allowance and stamps. (Text and measure
 * have none: they're used right on the pattern.) */
type PatternTool = "seam_allowance" | "stamp";
function currentPatternTool(): PatternTool | null {
  const tool = Engine.settings.activeTool;
  return tool === "seam_allowance" || tool === "stamp" ? tool : null;
}

export interface EditActions {
  setTool: (tool: Tool) => void;
  undo: () => void;
  redo: () => void;
  flipH: () => void;
  flipV: () => void;
  rotate: () => void;
  toggleDrawer: () => void;
  save: () => void;
  project?: () => void;
  /** Redraws the rail and toolbar (after a selection or setting changes). */
  refresh: () => void;
  /** Redraws the pattern. */
  refreshCanvas: () => void;
  /** Whether there are unsaved edits to the pattern. */
  isDirty?: boolean;
  /** Leaves Check pieces. */
  closeCheck?: () => void;
  /** Opens Check pieces at a piece. */
  checkPieces?: (name: string, names?: string[]) => void;
}

function railButton(opts: { icon: IconName | (() => SVGElement | HTMLElement); title: string; label?: string; active?: boolean; disabled?: boolean; className?: string; onclick: () => void; iconStyle?: string }) {
  return el("button", {
    class: `btn-ghost ${opts.className ?? ""} ${opts.active ? "active" : ""}`.trim(),
    title: opts.title,
    ...(opts.label ? { "data-label": opts.label } : {}),
    "aria-pressed": opts.active === undefined ? undefined : String(opts.active),
    disabled: !!opts.disabled,
    onclick: opts.onclick,
  }, [typeof opts.icon === "string"
    ? icon(opts.icon, { ...(opts.iconStyle ? { style: opts.iconStyle } : {}) })
    : opts.icon()]);
}


function isAlterReady(): boolean {
  const alter = AlterEngine.alterState;
  const isSlash = alter.mode === "slash_spread";
  const isSeam = alter.mode === "add_seam";
  const princess = !isSlash && !isSeam && AlterEngine.isPrincess(alter.bustPatternType);
  return isSlash
    ? alter.slashStart !== null && alter.slashEnd !== null
    : isSeam
      ? AlterEngine.seamSplitsPiece()
      : !princess || !!alter.cfAlteredLayerName;
}

function modeRailButton(opts: { icon: IconName; label: string; title?: string; primary?: boolean; disabled?: boolean; className: string; onclick: () => void }) {
  return el("button", {
    type: "button",
    class: `${opts.primary ? "btn-primary" : "btn-ghost"} rail-btn-labeled ${opts.className}`.trim(),
    title: opts.title ?? opts.label,
    "aria-label": opts.label,
    disabled: !!opts.disabled,
    onclick: opts.onclick,
  }, [
    icon(opts.icon),
    el("span", { class: "rail-btn-label" }, [opts.label]),
  ]);
}

/** The rail: the tools (filled while on), then Delete; or the active mode's name and exit buttons. */
export function renderEditRail(actions: EditActions, _drawerOpen?: boolean, _isDirty?: boolean) {
  const active = Engine.settings.activeTool;

  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };

  if (Engine.isCheckingPieces()) {
    state.headerToolbar = el("div", { class: "rail-toolbar edit-rail edit-rail-mode" }, [
      el("div", { class: "edit-rail-mode-title" }, [t("Edit.checkPieces")]),
      el("div", { class: "toolbar-group" }, [
        modeRailButton({
          icon: "check",
          label: t("Common.done"),
          title: withShortcut(t("Common.done"), "cancel"),
          primary: true,
          className: "edit-check-done",
          onclick: () => actions.closeCheck?.(),
        }),
      ]),
    ]);
    state.headerActions = [];
    return;
  }

  if (isFindPiecesWizardActive()) {
    state.headerToolbar = el("div", { class: "rail-toolbar edit-rail edit-rail-mode" }, [
      el("div", { class: "edit-rail-mode-title" }, [t("Edit.split")]),
      el("div", { class: "toolbar-group" }, [
        modeRailButton({
          icon: "close",
          label: t("Common.cancel"),
          title: withShortcut(t("Common.cancel"), "cancel"),
          className: "edit-find-pieces-cancel",
          onclick: () => closeFindPiecesWizard({ refresh: actions.refresh, refreshCanvas: actions.refreshCanvas }),
        }),
        modeRailButton({
          icon: "check",
          label: t("Edit.split"),
          primary: true,
          disabled: !canApplyFindPiecesWizard(),
          className: "edit-find-pieces-apply",
          onclick: () => applyFindPiecesWizard({ refresh: actions.refresh, refreshCanvas: actions.refreshCanvas, checkPieces: actions.checkPieces }),
        }),
      ]),
    ]);
    state.headerActions = [];
    return;
  }

  if (active === "alter" && AlterEngine.alterState.mode !== "none") {
    const mode = AlterEngine.alterState.mode;
    const isSlash = mode === "slash_spread";
    const isSeam = mode === "add_seam";
    const modeName = isSlash ? t("Edit.slashSpread") : isSeam ? t("Edit.addSeam") : t("Edit.bustAdjustment");
    state.headerToolbar = el("div", { class: "rail-toolbar edit-rail edit-rail-mode" }, [
      el("div", { class: "edit-rail-mode-title" }, [modeName]),
      el("div", { class: "toolbar-group" }, [
        modeRailButton({
          icon: "close",
          label: t("Common.cancel"),
          title: withShortcut(t("Common.cancel"), "cancel"),
          className: "edit-alter-cancel",
          onclick: () => {
            AlterEngine.cancelAlteration();
            redraw();
          },
        }),
        modeRailButton({
          icon: "check",
          label: t("Common.apply"),
          primary: true,
          disabled: !isAlterReady(),
          className: "edit-alter-apply",
          onclick: () => {
            if (isSlash || isSeam) AlterEngine.commitAlteration();
            else AlterEngine.commitBustAlteration();
            redraw();
          },
        }),
      ]),
    ]);
    state.headerActions = [];
    return;
  }

  const toolButton = (value: Tool, icon: IconName | (() => SVGElement | HTMLElement), title: string, label: string, className: string) =>
    railButton({
      icon,
      title,
      label,
      active: active === value,
      className: `btn-edit-tool ${className}`,
      // Pressing the tool that's on goes back to Select.
      onclick: () => {
        actions.setTool(active === value && value !== "select" ? "select" : value);
      },
    });

  // Paths (the Lines tool in the code): pen, points, notches and seam allowance in one tool (always opens to pen).
  const linesOn = Engine.isLinesTool(active);
  const linesButton = railButton({
    icon: "polygon",
    title: t("Edit.paths"),
    label: t("Edit.paths"),
    active: linesOn,
    className: "btn-edit-tool btn-edit-lines",
    onclick: () => actions.setTool(linesOn ? "select" : "trace"),
  });
  const activeIndex =
    active === "select" ? 0
    : linesOn ? 1
    : active === "rectangle" ? 2
    : active === "text" ? 3
    : active === "stamp" ? 4
    : active === "guideline" ? 5
    : active === "layout" ? 6
    : -1;
  const tools = el("div", {
    class: "toolbar-group edit-rail-tools",
    role: "group",
    "aria-label": t("Edit.tools"),
    style: `--active-index: ${activeIndex}`,
  }, [
    toolButton("select", "near_me", withShortcut(t("Edit.select"), "editSelect"), t("Edit.select"), "btn-edit-select"),
    linesButton,
    toolButton("rectangle", "crop_square", withShortcut(t("Core.rectangle"), "rectangle"), t("Core.rectangle"), "btn-edit-rectangle"),
    toolButton("text", "title", withShortcut(t("Core.text"), "text"), t("Core.text"), "btn-edit-text"),
    toolButton("stamp", "approval", withShortcut(t("Edit.stamps"), "editStamps"), t("Edit.stampsShort"), "btn-edit-stamp"),
    toolButton("guideline", "straighten", withShortcut(t("Core.measure"), "editMeasure"), t("Core.measure"), "btn-edit-measure btn-edit-guideline"),
    toolButton("layout", "auto_awesome_mosaic", t("Edit.layout"), t("Edit.layout"), "btn-edit-layout"),
  ]);

  // One Delete for every tool: what it deletes depends on the tool (see delete.ts).
  const deleteAction = el("div", { class: "toolbar-group" }, [
    railButton({
      icon: "delete",
      title: withShortcut(t("Common.delete"), "delete"),
      label: t("Common.delete"),
      className: "btn-edit-delete",
      disabled: !canDeleteForTool(),
      onclick: () => {
        if (deleteForTool()) {
          actions.refresh();
          actions.refreshCanvas();
        }
      },
    }),
  ]);

  state.headerToolbar = el("div", { class: "rail-toolbar edit-rail" }, [tools, deleteAction]);
  state.headerActions = [];
}

function selectModeControl(value: SelectMode, onChange: (mode: SelectMode) => void, kind: "items" | "nodes") {
  return renderSegmentedControl<SelectMode>({
    options: [
      { value: "pointer", icon: "arrow_selector_tool", label: kind === "items" ? t("Edit.pointerItems") : t("Edit.pointerNodes"), text: t("Edit.pointer") },
      { value: "lasso", icon: "lasso_select", label: t("Edit.lasso"), text: t("Edit.lassoShort") },
    ],
    value,
    onChange,
    ariaLabel: t("Edit.selectWith"),
  });
}

function iconButton(opts: { iconStyle?: string; icon: IconName; title: string; label?: string; disabled?: boolean; active?: boolean; danger?: boolean; className?: string; onclick: () => void }) {
  return el("button", {
    class: `btn-ghost icon-only ${opts.className ?? ""} ${opts.danger ? "danger" : ""} ${opts.active ? "active" : ""}`.trim(),
    title: opts.title,
    ...(opts.label ? { "data-label": opts.label } : {}),
    disabled: !!opts.disabled,
    ...(opts.active === undefined ? {} : { "aria-pressed": String(opts.active) }),
    onclick: () => {
      if (!opts.disabled) opts.onclick();
    },
  }, [icon(opts.icon, { ...(opts.iconStyle ? { style: opts.iconStyle } : {}) })]);
}

function selectedItems(): paper.Item[] {
  const items = Engine.paperScope?.project?.selectedItems.filter((item) => item.name !== "fabricBoundary" && !item.data?.isHelper) || [];
  if (items.length > 0) return items;
  if (Engine.settings.activeTool === "node" && Engine.selectedPathForHandles && Engine.selectedPathForHandles.isInserted()) {
    return [Engine.selectedPathForHandles];
  }
  return [];
}

/** The name being typed for a new piece made from what's picked, or null when not naming one. */
let newPieceName: string | null = null;
/** The name field takes the keyboard when it first shows, not on every redraw. */
let focusNewPieceName = false;

/** Naming the new piece: the name, then make it or don't. */
function newPieceField(actions: EditActions): HTMLElement {
  const make = () => {
    const name = newPieceName ?? "";
    newPieceName = null;
    Engine.moveSelectionToGroup("new", name);
    actions.refresh();
    actions.refreshCanvas();
  };
  const cancel = () => {
    newPieceName = null;
    actions.refresh();
  };
  const input = el("input", {
    type: "text",
    class: "edit-new-piece-name",
    value: newPieceName ?? "",
    "aria-label": t("Edit.newPieceName"),
    placeholder: t("Edit.newPieceName"),
    enterkeyhint: "done",
    oninput: (e: Event) => {
      newPieceName = (e.target as HTMLInputElement).value;
    },
    onkeydown: (e: KeyboardEvent) => {
      // Typing a name doesn't pick tools.
      e.stopPropagation();
      if (e.key === "Enter") make();
      else if (e.key === "Escape") cancel();
    },
  }) as HTMLInputElement;
  if (focusNewPieceName) {
    focusNewPieceName = false;
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }
  return el("div", { class: "edit-new-piece-field" }, [
    input,
    iconButton({ icon: "check", title: t("Common.done"), label: t("Common.done"), className: "edit-new-piece-make", onclick: make }),
    iconButton({ icon: "close", title: t("Common.cancel"), label: t("Common.cancel"), className: "edit-new-piece-cancel", onclick: cancel }),
  ]);
}

/** The Lines tool's modes: what a tap does (points, waypoints and lines can be dragged in all). */
function linesModeControl(mode: Engine.LinesMode, actions: EditActions): HTMLElement {
  const option = (value: Engine.LinesMode, iconName: IconName, labelKey: string, shortcut: ShortcutId, textKey = labelKey) => ({
    value,
    icon: iconName,
    label: t(labelKey),
    title: withShortcut(t(labelKey), shortcut),
    text: t(textKey),
  });
  return renderSegmentedControl<Engine.LinesMode>({
    options: [
      option("trace", "pen", "Edit.pen", "line"),
      option("node", "polyline", "Edit.node", "editPoints"),
      option("notch", "notch", "Edit.notch", "editNotch"),
      option("seam_allowance", "select_all", "Edit.seamAllowance", "editSeamAllowance", "Edit.seamShort"),
    ],
    value: mode,
    onChange: (value) => actions.setTool(value),
    ariaLabel: t("Edit.paths"),
    className: "edit-lines-mode",
  });
}

/** Picked in the piece dropdown for a new piece (not a piece's name: those are paper-safe). */
const NEW_PIECE = "\u0000new";

/** Largest non-empty text in `picked`, to pre-fill a new piece's name. */
function largestTextInSelection(picked: paper.Item[]): string | null {
  type Candidate = { text: string; size: number; area: number };
  let best: Candidate | null = null;
  const consider = (c: Candidate) => {
    if (!best || c.size > best.size || (c.size === best.size && c.area > best.area)) {
      best = c;
    }
  };
  const visit = (item: paper.Item) => {
    if (item.className === "PointText") {
      const pt = item as paper.PointText;
      const text = (pt.content || "").trim().replace(/\s+/g, " ");
      if (!text) return;
      const fontSize = typeof pt.fontSize === "number" ? pt.fontSize : parseFloat(String(pt.fontSize)) || 0;
      const size = fontSize * Math.abs(pt.scaling?.y ?? 1);
      const area = pt.bounds?.area || 0;
      consider({ text, size, area });
      return;
    }
    if (item.children) {
      for (const child of item.children) visit(child);
    }
  };
  for (const item of picked) visit(item);
  return (best as Candidate | null)?.text ?? null;
}

/** Start/end arrow and grainline controls for an open path. */
function renderOpenPathControls(
  openPath: NonNullable<ReturnType<typeof Engine.getActiveNodeOpenPath>>,
  actions: EditActions,
  content: HTMLElement[],
): void {
  const hasStart = openPath.arrowMode === "start" || openPath.arrowMode === "both";
  const hasEnd = openPath.arrowMode === "end" || openPath.arrowMode === "both";
  content.push(
    iconButton({
      icon: hasStart ? "arrow_back" : "horizontal_rule",
      title: t("Edit.startArrow"),
      label: t("Edit.startArrow"),
      active: hasStart,
      className: "btn-node-arrow-start",
      onclick: () => {
        const nextStart = !hasStart;
        const nextMode = nextStart && hasEnd ? "both" : nextStart ? "start" : hasEnd ? "end" : "none";
        if (openPath.isGrainline && openPath.grainlineGroup) {
          Engine.setGrainlineArrowMode(openPath.grainlineGroup, nextMode);
        } else {
          Engine.setPathArrowMode(openPath.path, nextMode);
        }
        actions.refresh();
        actions.refreshCanvas();
      },
    }),
    iconButton({
      icon: hasEnd ? "arrow_forward" : "horizontal_rule",
      title: t("Edit.endArrow"),
      label: t("Edit.endArrow"),
      active: hasEnd,
      className: "btn-node-arrow-end",
      onclick: () => {
        const nextEnd = !hasEnd;
        const nextMode = hasStart && nextEnd ? "both" : hasStart ? "start" : nextEnd ? "end" : "none";
        if (openPath.isGrainline && openPath.grainlineGroup) {
          Engine.setGrainlineArrowMode(openPath.grainlineGroup, nextMode);
        } else {
          Engine.setPathArrowMode(openPath.path, nextMode);
        }
        actions.refresh();
        actions.refreshCanvas();
      },
    }),
    textButton({
      text: t("Core.grainline"),
      title: openPath.isGrainline ? t("Edit.removeGrainline") : t("Core.grainline"),
      active: openPath.isGrainline,
      className: "btn-grainline-toggle",
      onclick: () => {
        if (openPath.isGrainline && openPath.grainlineGroup) {
          const newLine = Engine.setPathAsGrainline(openPath.grainlineGroup, false);
          if (newLine && newLine.className === "Path") {
            Engine.updatePathHandles(newLine as paper.Path);
          }
        } else {
          const gl = Engine.setPathAsGrainline(openPath.path, true);
          if (gl && gl.className === "Group") {
            const mainLine = (gl as paper.Group).children.find(
              (c) => c.className === "Path" && !c.data?.isArrowHead && !c.data?.isHelper
            ) as paper.Path;
            if (mainLine) Engine.updatePathHandles(mainLine);
          }
        }
        actions.refresh();
        actions.refreshCanvas();
      },
    }),
  );
}

/** Which piece what's picked is in, to move it to another or to a new one. */
function pieceChoice(picked: paper.Item[], actions: EditActions): HTMLElement {
  const pieces = Engine.getPatternLayers();
  const inPieces = new Set(picked.map((i) => i.layer?.name).filter((n): n is string => !!n));
  const current = inPieces.size === 1 ? [...inPieces][0] : "";
  const choice = renderDropdown(
    [
      {
        value: NEW_PIECE,
        label: () => el("span", { class: "edit-new-piece-option" }, [icon("piece"), t("Edit.newPiece")]),
      },
      ...(current ? [] : [{ value: "", label: t("Edit.severalPieces"), disabled: true }]),
      ...pieces.map((l) => ({ value: l.name, label: l.data?.isMarkings ? t("Edit.markings") : l.name })),
    ],
    current,
    (val: string) => {
      if (val === current) return;
      if (val === NEW_PIECE) {
        newPieceName = largestTextInSelection(picked) || Engine.nextPieceName();
        focusNewPieceName = true;
        actions.refresh();
        return;
      }
      Engine.moveSelectionToGroup(val);
      actions.refresh();
      actions.refreshCanvas();
    },
  );
  choice.classList.add("edit-piece-choice");
  choice.setAttribute("title", t("Edit.piece"));
  return choice;
}

/** The top toolbar: the active tool's options. */
const selectAlterPopover = anchoredPopover();

function selectMoreButton(actions: EditActions): HTMLElement {
  const active = Engine.isSelectMore();
  return textButton({
    icon: "add_box",
    text: t("Edit.selectMore"),
    title: t("Edit.selectMore"),
    active,
    className: "edit-select-more",
    onclick: () => {
      Engine.setSelectMore(!active);
      actions.refresh();
    },
  });
}

export function renderEditToolbar(actions: EditActions): HTMLElement {
  const s = Engine.settings;
  const content: HTMLElement[] = [];
  if (s.activeTool !== "select" && s.activeTool !== "node") newPieceName = null;

  // Lines: which mode, before the mode's own options.
  if (Engine.isLinesTool(s.activeTool)) content.push(linesModeControl(s.activeTool, actions));

  if (s.activeTool === "select") {
    const picked = selectedItems();
    const hasSelection = picked.length > 0;
    // How many things are picked: lines (and texts, stamps…), or a whole piece.
    const count = hasSelection ? Engine.getTopLevelItems(picked).length : Engine.isPiecePicked() ? 1 : 0;
    content.push(
      selectModeControl(s.selectTool === "lasso" ? "lasso" : "pointer", (mode) => {
        s.selectTool = mode;
        Engine.saveSettings();
        actions.refresh();
      }, "items"),
      selectMoreButton(actions),
    );
    if (count > 0) {
      content.push(renderSelectionChip(count, () => {
        Engine.deselectEverything();
        actions.refresh();
        actions.refreshCanvas();
      }));
    }
    content.push(
      iconButton({
        icon: "content_copy",
        title: withShortcut(t("Common.duplicate"), "duplicate"),
        label: t("Common.duplicate"),
        className: "edit-duplicate",
        disabled: count === 0,
        onclick: () => {
          Engine.duplicateSelection();
          actions.refresh();
          actions.refreshCanvas();
        },
      }),
      iconButton({ icon: "rotate_right", title: withShortcut(t("Common.rotateRight"), "rotateCW"), label: t("Common.rotate"), className: "btn-edit-rotate", disabled: count === 0, onclick: actions.rotate }),
      iconButton({ icon: "flip", title: withShortcut(t("Common.flipHorizontal"), "flipH"), label: t("Common.flipH"), className: "btn-edit-flip-h", disabled: count === 0, onclick: actions.flipH }),
      iconButton({ icon: "flip", title: withShortcut(t("Common.flipVertical"), "editFlipV"), label: t("Common.flipV"), className: "btn-edit-flip-v", disabled: count === 0, onclick: actions.flipV, iconStyle: "transform: rotate(90deg)" }),
    );
    // Whole piece picked: Alter button opens the piece's alteration menu right from the canvas.
    if (!hasSelection && Engine.isPiecePicked()) {
      const layer = Engine.getActiveLayer();
      if (layer) {
        const pieceName = layer.name || t("Edit.piece");
        const alterBtn = textButton({
          icon: "tune",
          text: t("Edit.alter"),
          title: t("Edit.alter"),
          className: "edit-select-alter",
          onclick: () => {
            openMenuPopover(
              selectAlterPopover,
              alterBtn,
              t("Edit.alter"),
              "edit-piece-menu edit-select-alter-menu",
              buildPieceAlterationMenuItems(layer, pieceName, () => {
                actions.refresh();
                actions.refreshCanvas();
              }),
            );
          },
        });
        alterBtn.setAttribute("aria-haspopup", "menu");
        alterBtn.setAttribute("aria-expanded", "false");
        content.push(alterBtn);
      }
    }
    // The piece what's picked is in: another, or a new one (named here).
    if (newPieceName !== null && hasSelection) {
      content.push(newPieceField(actions));
    } else {
      newPieceName = null;
      if (hasSelection) content.push(pieceChoice(picked, actions));
    }
  } else if (s.activeTool === "node") {
    const selectedNodes = Engine.getSelectedSegmentsForHandles();
    const shown = Engine.selectedPathForHandles;
    content.push(
      selectModeControl(s.nodeSelectTool === "lasso" ? "lasso" : "pointer", (mode) => {
        s.nodeSelectTool = mode;
        Engine.saveSettings();
        actions.refresh();
      }, "nodes"),
      selectMoreButton(actions),
    );
    // An open line: its ends joined, closing the shape.
    if (Engine.canCloseLine(shown)) {
      content.push(iconButton({
        icon: "polygon",
        title: t("Edit.closeLine"),
        label: t("Edit.closeLine"),
        className: "edit-close-line",
        onclick: () => {
          Engine.closeLine(shown);
          actions.refresh();
          actions.refreshCanvas();
        },
      }));
    }
    if (shown) {
      content.push(iconButton({
        icon: "horizontal_rule",
        title: t("Common.straighten"),
        label: t("Common.straighten"),
        className: "edit-straighten",
        disabled: !Engine.canStraightenLine(shown),
        onclick: () => {
          Engine.straightenLine(shown);
          actions.refresh();
          actions.refreshCanvas();
        },
      }));
    }

    const openPath = Engine.getActiveNodeOpenPath();
    if (openPath) {
      renderOpenPathControls(openPath, actions, content);
    }

    const picked = selectedItems();
    if (newPieceName !== null && picked.length > 0) {
      content.push(newPieceField(actions));
    } else {
      newPieceName = null;
      if (picked.length > 0) content.push(pieceChoice(picked, actions));
    }

    // Where the selected point(s) are, to type an exact position.
    if (selectedNodes.length > 0) {
      const unit: "in" | "cm" = s.nodeUnit === "cm" ? "cm" : "in";
      const avg = {
        x: selectedNodes.reduce((sum, n) => sum + n.point.x, 0) / selectedNodes.length,
        y: selectedNodes.reduce((sum, n) => sum + n.point.y, 0) / selectedNodes.length,
      };
      const toggleUnit = () => {
        s.nodeUnit = unit === "in" ? "cm" : "in";
        Engine.saveSettings();
        actions.refresh();
      };
      const step = unit === "in" ? 0.125 : 0.1;
      const position = (axis: "x" | "y") =>
        el("div", { class: "control-group" }, [
          el("label", {}, [axis === "x" ? "X" : "Y"]),
          renderStepper(
            Number(Engine.projectToUnit(avg[axis], unit).toFixed(2)),
            null,
            null,
            (val, typing) => {
              // A number being typed isn't final: the point moves when it's entered, not on each digit.
              if (typing) return;
              const target = Engine.unitToProject(val, unit);
              const delta = target - avg[axis];
              if (Math.abs(delta) < 1e-6) return;
              Engine.moveSelectedNodes(axis === "x" ? delta : 0, axis === "y" ? delta : 0);
              avg[axis] = target;
              actions.refreshCanvas();
            },
            step,
            false,
            undefined,
            { unit, onToggleUnit: toggleUnit, prefix: axis === "x" ? "X" : "Y", relativeEntry: true },
          ),
        ]);
      content.push(position("x"), position("y"));
    }
  } else if (s.activeTool === "trace") {
    if (!Engine.activeTracePath) {
      const openPath = Engine.getActiveNodeOpenPath();
      if (openPath && !openPath.path.closed && openPath.path.segments.length === 2) {
        renderOpenPathControls(openPath, actions, content);
      }
      // A line just finished: Delete it from here too.
      if (canDeleteForTool()) {
        content.push(iconButton({
          icon: "delete",
          title: withShortcut(t("Common.delete"), "delete"),
          label: t("Common.delete"),
          className: "edit-pen-delete",
          onclick: () => {
            if (deleteForTool()) {
              actions.refresh();
              actions.refreshCanvas();
            }
          },
        }));
      }
    }
  } else if (s.activeTool === "rectangle") {
    renderRectangleControls(actions, content);
  } else if (currentPatternTool()) {
    renderPatternControls(actions, content);
  } else if (s.activeTool === "alter" && AlterEngine.alterState.mode !== "none") {
    renderAlterControls(actions, content);
  } else if (s.activeTool === "check") {
    // Everything is on the card.
  } else if (s.activeTool === "layout") {
    renderLayoutControls(actions, content);
  }

  const scroll = el("div", { class: "toolbar-menu-content" }, content);

  // Nothing to show (the text and measure tools): the strip is hidden.
  // During an alteration the toolbar takes the guides' purple, so it reads as a change in progress.
  const altering = s.activeTool === "alter" && AlterEngine.alterState.mode !== "none";
  return el("div", {
    class: "app-toolbar edit-toolbar",
    "data-empty": String(content.length === 0),
    ...(altering ? { "data-alter": AlterEngine.alterState.mode } : {}),
  }, [
    el("div", { class: "toolbar-section edit-toolbar-tools" }, [scroll]),
  ]);
}

/** The floating button that opens the drawer (pieces, fabric, history, downloads), with Undo,
 * Redo and Save beside it, in a row along the bottom, while the drawer's closed. It has grab
 * handles at each end, to move it out of the way. */
export function renderDrawerToggle(actions: EditActions): HTMLElement {
  const toggle = el("div", { class: "edit-drawer-toggle" }, [
    ...undoRedoButtons(actions.undo, actions.redo),
    saveButton(actions.save, !!actions.isDirty),
    iconButton({
      icon: "view_sidebar",
      title: t("Edit.pattern"),
      label: t("Edit.pattern"),
      className: "btn-edit-drawer",
      onclick: actions.toggleDrawer,
    }),
  ]);
  makeFloatingDraggable(toggle, {
    id: "edit-drawer-toggle",
    orientation: "horizontal",
    gripOnly: true,
    snapToEdge: true,
    swipeToHide: { label: t("Edit.pattern") },
  });
  return toggle;
}

// ---- Draw: the rectangle ----

const PX_PER: Record<"in" | "cm", number> = { in: 96, cm: 96 / 2.54 };
const round2 = (n: number) => Math.round(n * 100) / 100;

function textButton(opts: { icon?: IconName; text: string; title?: string; primary?: boolean; active?: boolean; disabled?: boolean; className?: string; onclick: () => void }) {
  return el("button", {
    class: `${opts.primary ? "btn-primary" : "btn-ghost"} ${opts.active ? "active" : ""} ${opts.className ?? ""}`.trim(),
    title: opts.title ?? opts.text,
    disabled: !!opts.disabled,
    ...(opts.active === undefined ? {} : { "aria-pressed": String(opts.active) }),
    onclick: () => {
      if (!opts.disabled) opts.onclick();
    },
  }, [...(opts.icon ? [icon(opts.icon)] : []), opts.text]);
}

/** The rectangle's size. */
function renderRectangleControls(actions: EditActions, content: HTMLElement[]): void {
  const s = Engine.settings;
  const rect = Engine.getSelectedRectangleItem();
  const unit: "in" | "cm" = s.rectangleUnit === "cm" ? "cm" : "in";
  const w = rect ? round2(rect.bounds.width / PX_PER[unit]) : parseFloat(s.rectangleWidth) || (unit === "cm" ? 10 : 4);
  const h = rect ? round2(rect.bounds.height / PX_PER[unit]) : parseFloat(s.rectangleHeight) || (unit === "cm" ? 10 : 4);
  const step = unit === "cm" ? 0.5 : 0.25;
  const toggleUnit = () => {
    Engine.toggleRectangleUnit();
    actions.refresh();
  };
  const side = (which: "w" | "h") => {
    const stepper = renderStepper(which === "w" ? w : h, 0.1, null, (val) => {
      if (rect) {
        Engine.pushHistory(t("Edit.historyRect"));
        Engine.updateSelectedRectangleDimensions(which === "w" ? val : undefined, which === "h" ? val : undefined);
        actions.refreshCanvas();
      } else if (which === "w") {
        s.rectangleWidth = val.toFixed(2);
      } else {
        s.rectangleHeight = val.toFixed(2);
      }
      Engine.saveSettings();
    }, step, false, undefined, { unit, onToggleUnit: toggleUnit, prefix: which === "w" ? "W" : "H" });
    stepper.querySelector("input")?.setAttribute("aria-label", which === "w" ? t("Edit.rectWidth") : t("Edit.rectHeight"));
    return stepper;
  };
  content.push(side("w"), side("h"));
}

// ---- Pattern: seam allowance, stamps ----

/** The symbols to place: a buttonhole (drawn), then icons. */
const SYMBOLS: { value: string; icon?: IconName; labelKey: string }[] = [
  { value: "svg-buttonhole", labelKey: "Edit.symbolButtonhole" },
  { value: "close", icon: "close", labelKey: "Edit.symbolCross" },
  { value: "radio_button_unchecked", icon: "radio_button_unchecked", labelKey: "Edit.symbolCircle" },
  { value: "add_circle", icon: "add_circle", labelKey: "Edit.symbolCirclePlus" },
  { value: "star", icon: "star", labelKey: "Edit.symbolStar" },
];

function buttonholeIcon() {
  return el("svg", { viewBox: "-12 -12 24 24", class: "edit-buttonhole-icon", "aria-hidden": "true" }, [
    el("line", { x1: "-8", y1: "0", x2: "8", y2: "0" }),
    el("line", { x1: "-8", y1: "-4", x2: "-8", y2: "4" }),
    el("line", { x1: "8", y1: "-4", x2: "8", y2: "4" }),
  ]);
}

function renderPatternControls(actions: EditActions, content: HTMLElement[]): void {
  const s = Engine.settings;
  const tool = currentPatternTool()!;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };

  if (tool === "seam_allowance") {
    const path = Engine.activeSeamAllowancePath;
    const side = path ? Engine.selectedSeamSegmentIndex : -1;
    const unit: "in" | "cm" = s.seamAllowanceUnit === "cm" ? "cm" : "in";
    let value = parseFloat(s.seamAllowanceDistance) || (unit === "cm" ? 1.5 : 0.5);
    const override = side >= 0 ? path?.data?.segmentOverrides?.[side] : undefined;
    if (override !== undefined) value = parseFloat(String(override));
    const apply = (val: number) => {
      Engine.pushHistory(t("Edit.historySeam"));
      if (side >= 0) Engine.updateSelectedSeamAllowanceSegment(val);
      else {
        s.seamAllowanceDistance = String(val);
        if (path) Engine.applySeamAllowanceToSelection();
      }
      Engine.saveSettings();
      actions.refreshCanvas();
    };
    const stepper = renderStepper(value, 0, null, apply, unit === "cm" ? 0.5 : 0.125, false, undefined, {
      unit,
      onToggleUnit: () => {
        s.seamAllowanceUnit = unit === "in" ? "cm" : "in";
        const converted = Math.round((unit === "in" ? value * 2.54 : value / 2.54) * 100) / 100;
        apply(converted);
        actions.refresh();
      },
      prefix: side >= 0 ? `S${side + 1}` : "SA",
    });
    stepper.querySelector("input")?.setAttribute("aria-label", t("Edit.seamAllowance"));
    content.push(el("div", { class: "control-group" }, [
      el("label", {}, [side >= 0 ? t("Edit.seamSide").replace("{n}", String(side + 1)) : t("Edit.seamAllSides")]),
      stepper,
    ]));
    // Like an aspect-ratio lock: linked, every side changes together. Unlinking picks the first
    // side to change on its own; picking a side on the pattern unlinks too.
    if (path) {
      const linked = Engine.seamSidesLinked();
      content.push(iconButton({
        icon: linked ? "link" : "link_off",
        title: t("Edit.seamSameAllSides"),
        label: t("Edit.seamSameAllSides"),
        active: linked,
        className: "edit-seam-link",
        onclick: () => {
          if (linked) Engine.setActiveSeamAllowancePath(path, 0);
          else Engine.linkSeamSides();
          redraw();
        },
      }));
    }
    return;
  }

  // Stamps
  const current = s.currentStampIcon && s.currentStampIcon !== "svg-custom" ? s.currentStampIcon : "svg-buttonhole";
  const symbols = renderSegmentedControl<string>({
    options: SYMBOLS.map((sym) => ({ value: sym.value, icon: sym.icon ?? "horizontal_rule", label: t(sym.labelKey) })),
    value: current,
    onChange: (value) => {
      s.currentStampIcon = value;
      Engine.saveSettings();
      actions.refresh();
    },
    ariaLabel: t("Edit.stamps"),
    className: "edit-symbols",
  });
  // The buttonhole is drawn, not an icon.
  const holeIcon = symbols.querySelector('[data-value="svg-buttonhole"] .segmented-icon');
  if (holeIcon) {
    const svg = buttonholeIcon();
    svg.setAttribute("class", "segmented-icon edit-buttonhole-icon");
    holeIcon.replaceWith(svg);
  }
  content.push(symbols);
}

// ---- An alteration being set up: its options, then Cancel or Apply ----

/** How much to spread (or overlap), in its unit. */
function alterAmount(onChange: () => void, redraw: () => void): HTMLElement {
  const alter = AlterEngine.alterState;
  const unit = alter.spreadUnit === "cm" ? "cm" : "in";
  // A princess seam's small bust: this much comes off each panel seam's curve.
  const shave = alter.mode === "bust_adjustment" && AlterEngine.isPrincess(alter.bustPatternType) && alter.spreadDirection === "remove";
  const stepper = renderStepper(alter.spreadAmount, 0, 50, (val) => {
    alter.spreadAmount = val;
    onChange();
  }, unit === "cm" ? 0.5 : 0.125, false, (v) => AlterEngine.formatFractionOrDecimal(v, unit), {
    unit,
    ...(shave ? { prefix: t("Bust.takeIn") } : {}),
    onToggleUnit: () => toggleAmountUnit(onChange, redraw),
  });
  stepper.querySelector("input")?.setAttribute("aria-label", shave ? t("Bust.takeInTitle") : t("Edit.amount"));
  if (shave) stepper.title = t("Bust.takeInTitle");
  return stepper;
}

/** Inches to cm or back, for the amount (and a princess seam's shortening, shown in the same unit). */
function toggleAmountUnit(onChange: () => void, redraw: () => void) {
  const alter = AlterEngine.alterState;
  const toCm = alter.spreadUnit !== "cm";
  alter.spreadUnit = toCm ? "cm" : "in";
  alter.spreadAmount = toCm ? Number((alter.spreadAmount * 2.54).toFixed(1)) : Number((alter.spreadAmount / 2.54).toFixed(2));
  onChange();
  redraw();
}

/** Add or take out: spread or overlap, or a full or small bust. */
function alterDirection(add: { text: string; label: string }, remove: { text: string; label: string }, onChange: () => void) {
  const alter = AlterEngine.alterState;
  return renderSegmentedControl<"add" | "remove">({
    options: [
      { value: "add", ...add },
      { value: "remove", ...remove },
    ],
    value: alter.spreadDirection === "remove" ? "remove" : "add",
    onChange: (d) => {
      alter.spreadDirection = d;
      onChange();
    },
    ariaLabel: t("Edit.direction"),
    className: "edit-alter-direction",
  });
}

/** A princess seam's centre front, chosen from the pieces to alter with the side front. */
function centreFrontControls(redraw: () => void): HTMLElement[] {
  const alter = AlterEngine.alterState;
  const mine = [alter.originalLayerName, alter.alteredLayerName, alter.cfAlteredLayerName];
  const pieces = Engine.getLayoutPieces().filter((l) => !l.data?.alterationRecord && !mine.includes(l.name));
  const choice = renderDropdown(
    [{ value: "", label: t("Bust.chooseCentreFront") }, ...pieces.map((l) => ({ value: l.name, label: l.name }))],
    alter.cfOriginalLayerName ?? "",
    (name: string) => {
      const layer = Engine.paperScope?.project.layers.find((l) => l.name === name);
      if (layer) {
        AlterEngine.choosePrincessCentreFront(layer);
        AlterEngine.applyBustAdjust();
      }
      redraw();
    },
  );
  choice.classList.add("edit-centre-front-choice");
  choice.setAttribute("title", t("Bust.chooseCentreFront"));
  return [choice];
}

/**
 * A princess seam's small bust: how much shorter each stitched panel seam is made, by overlapping
 * (worked out from the panel seams' lengths, shown on them).
 */
function princessOverlap(onChange: () => void, redraw: () => void): HTMLElement {
  const alter = AlterEngine.alterState;
  const unit = alter.spreadUnit === "cm" ? "cm" : "in";
  const perUnit = unit === "cm" ? 96 / 2.54 : 96;
  const stepper = renderStepper(alter.princessOverlapPx / perUnit, 0, 50, (val) => {
    alter.princessOverlapPx = val * perUnit;
    onChange();
  }, unit === "cm" ? 0.1 : 0.0625, false, (v) => AlterEngine.formatFractionOrDecimal(v, unit, 16), {
    unit,
    prefix: t("Bust.shorten"),
    onToggleUnit: () => toggleAmountUnit(onChange, redraw),
  });
  stepper.title = t("Bust.shortenTitle");
  stepper.querySelector("input")?.setAttribute("aria-label", t("Bust.shortenTitle"));
  stepper.classList.add("edit-princess-overlap");
  return stepper;
}

function renderAlterControls(actions: EditActions, content: HTMLElement[]): void {
  const alter = AlterEngine.alterState;
  const isSlash = alter.mode === "slash_spread";
  const isSeam = alter.mode === "add_seam";
  const princess = !isSlash && !isSeam && AlterEngine.isPrincess(alter.bustPatternType);
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const applySlash = () => {
    AlterEngine.applySpread();
    actions.refreshCanvas();
  };
  const applyBust = () => {
    AlterEngine.applyBustAdjust();
    actions.refreshCanvas();
  };

  // Both alterations hinge inside the seam allowance.
  const saUnit = AlterEngine.getBustSeamAllowanceUnit() === "cm" ? "cm" : "in";
  const sa = renderStepper(AlterEngine.getBustSeamAllowanceValue(), 0, 20, (val) => {
    AlterEngine.setBustSeamAllowance(`${val} ${saUnit}`);
    actions.refreshCanvas();
  }, saUnit === "cm" ? 0.25 : 0.125, false, (v) => AlterEngine.formatFractionOrDecimal(v, saUnit), {
    unit: saUnit,
    prefix: "SA",
    onToggleUnit: () => {
      const v = AlterEngine.getBustSeamAllowanceValue();
      AlterEngine.setBustSeamAllowanceUnit(saUnit === "in" ? "cm" : "in");
      AlterEngine.setBustSeamAllowance(saUnit === "in" ? `${Number((v * 2.54).toFixed(1))} cm` : `${Number((v / 2.54).toFixed(3))} in`);
      redraw();
    },
  });
  // Adding a seam adds this much on each side of it; the others hinge inside it.
  const saTitle = isSeam ? t("Edit.addSeamAllowance") : t("Edit.bustSeamAllowance");
  sa.querySelector("input")?.setAttribute("aria-label", saTitle);
  sa.title = saTitle;

  if (isSeam) {
    content.push(
      sa,
      iconButton({
        icon: "delete",
        title: withShortcut(t("Edit.deleteSeamPoint"), "delete"),
        label: t("Common.delete"),
        className: "edit-seam-delete-point",
        disabled: !AlterEngine.canRemoveSeamPoint(),
        onclick: () => {
          AlterEngine.removeSeamPoint();
          redraw();
        },
      }),
    );
  } else if (isSlash) {
    content.push(
      alterAmount(applySlash, redraw),
      alterDirection(
        { text: t("Edit.spread"), label: t("Edit.spread") },
        { text: t("Common.overlap"), label: t("Common.overlap") },
        () => {
          applySlash();
          actions.refresh();
        },
      ),
      renderSegmentedControl<"pivot" | "parallel">({
        options: [
          { value: "pivot", text: t("Edit.pivotShort"), label: t("Edit.pivot") },
          { value: "parallel", text: t("Edit.parallelShort"), label: t("Edit.parallel") },
        ],
        value: alter.spreadType === "parallel" ? "parallel" : "pivot",
        onChange: (v) => {
          alter.spreadType = v;
          applySlash();
          actions.refresh();
        },
        ariaLabel: t("Edit.spreadType"),
        className: "edit-alter-spread-type",
      }),
    );
    // Only a pivot turns about the seam line; a parallel spread moves the whole side.
    if (alter.spreadType !== "parallel") content.push(sa);
  } else {
    const variant = AlterEngine.getBustVariant(alter.bustPatternType);
    const style = renderDropdown(
      Object.values(AlterEngine.BUST_VARIANTS).map((v) => ({ label: t(`Bust.variants.${v.id}`), value: v.id })),
      variant.id,
      (id: string) => {
        AlterEngine.setBustPatternType(id as typeof alter.bustPatternType);
        redraw();
      },
    );
    style.classList.add("edit-bust-style");
    style.setAttribute("title", t("Edit.bustStyle"));


    content.push(
      style,
      ...(princess ? centreFrontControls(redraw) : []),
      alterAmount(applyBust, redraw),
      ...(princess && alter.spreadDirection === "remove" ? [princessOverlap(applyBust, redraw)] : []),
      alterDirection(
        { text: t("Edit.fbaShort"), label: t("Edit.fba") },
        { text: t("Edit.sbaShort"), label: t("Edit.sba") },
        () => {
          applyBust();
          actions.refresh();
        },
      ),
      sa,
    );
  }
}

function fabricShort(summary: { moreLength: number }): string {
  const needed = Engine.activeFabric().length + summary.moreLength;
  return t("Edit.fabricShort")
    .replace("{more}", Engine.formatFabricLength(summary.moreLength, "up"))
    .replace("{needed}", Engine.formatFabricLength(needed, "up"));
}

function renderLayoutControls(actions: EditActions, content: HTMLElement[]) {
  const fab = Engine.activeFabric();
  const unit: "in" | "cm" = fab.unit === "cm" ? "cm" : "in";
  const change = (fn: () => void) => {
    Engine.pushHistory(t("Edit.historyFabric"));
    fn();
    Engine.saveSettings();
    actions.refresh();
    actions.refreshCanvas();
  };
  const units = Engine.getFabricUnits();
  const toggleUnit = () => change(() => Engine.setFabricUnit("width", unit === "in" ? "cm" : "in"));
  const hasFabric = fab.width > 0;
  const STEP: Record<Engine.FabricUnit, number> = { in: 1, yd: 0.125, cm: 5, m: 0.1 };
  const SIZE_FIELDS = {
    width: { labelKey: "Common.width", ariaKey: "Edit.fabricWidth", unit: units.width },
    length: { labelKey: "Common.length", ariaKey: "Edit.fabricLength", unit: units.length },
    gap: { labelKey: "Edit.fabricGapLabel", ariaKey: "Edit.fabricGapLabel", unit },
  } as const;
  const size = (which: keyof typeof SIZE_FIELDS) => {
    const field = SIZE_FIELDS[which];
    const shownIn: Engine.FabricUnit = field.unit;
    const value = Engine.toFabricUnit(fab[which] || 0, shownIn);
    const stepper = renderStepper(
      value,
      0,
      null,
      (val, typing) => {
        if (!typing) Engine.pushHistory(t("Edit.historyFabric"));
        fab[which] = Engine.fromFabricUnit(val, shownIn);
        Engine.saveSettings();
        actions.refreshCanvas();
        if (!typing && hasFabric !== fab.width > 0) actions.refresh();
      },
      which === "gap" ? (unit === "cm" ? 0.25 : 0.125) : STEP[shownIn],
      false,
      (v) => Engine.formatFabricSize(v, shownIn),
      which === "gap"
        ? { unit, onToggleUnit: toggleUnit }
        : {
            unit: shownIn,
            unitChoices: Engine.FABRIC_UNITS,
            unitLabel: t("Common.unit"),
            onUnitChange: (next) => change(() => Engine.setFabricUnit(which, next as Engine.FabricUnit)),
          },
    );
    stepper.querySelector("input")?.setAttribute("aria-label", t(field.ariaKey));
    return el("div", { class: "control-group edit-layout-field" }, [
      el("label", {}, [t(field.labelKey)]),
      stepper,
    ]);
  };

  // Which fabric is laid out: one tab for each a piece is cut from, and Add fabric.
  const nextKind = Engine.nextFabricKind();
  content.push(
    el("div", { class: "edit-fabric-tabs", role: "tablist", "aria-label": t("Edit.fabric") }, [
      ...Engine.getLayoutFabrics().map(({ fabric, pieces }) =>
        el("button", {
          type: "button",
          role: "tab",
          class: `btn-ghost edit-fabric-tab ${fabric.id === fab.id ? "active" : ""}`.trim(),
          "aria-selected": String(fabric.id === fab.id),
          "data-fabric": fabric.id,
          onclick: () => {
            if (fabric.id === fab.id) return;
            Engine.setActiveFabric(fabric.id);
            Engine.saveSettings();
            actions.refresh();
            actions.refreshCanvas();
          },
        }, [t("Edit.fabricTab").replace("{name}", fabricName(fabric.id)).replace("{n}", String(pieces))]),
      ),
      ...(nextKind
        ? [el("button", {
            type: "button",
            class: "btn-ghost edit-fabric-add",
            title: t("Edit.addFabric"),
            onclick: () => change(() => {
              Engine.setActiveFabric(Engine.addFabricOfKind(nextKind).id);
            }),
          }, [icon("add"), t("Edit.addFabric")])]
        : []),
    ]),
  );

  content.push(size("width"), size("length"));

  // Pieces on this fabric whose cutting nobody has looked at: Check pieces steps through them.
  const guessed = Engine.getGuessedPieceNames(fab.id);
  const guessLine = guessed.length > 0
    ? el("button", {
        type: "button",
        class: "btn-ghost edit-fabric-guesses",
        onclick: () => actions.checkPieces?.(guessed[0], guessed),
      }, [tCount("Edit.guessedCutting", guessed.length)])
    : null;
  if (guessLine) content.push(guessLine);

  if (!hasFabric) return;

  const fit = () => {
    Engine.pushHistory(t("Edit.historyLayout"));
    const res = Engine.autofitPieces();
    Engine.saveSettings();
    actions.refresh();
    actions.refreshCanvas();
    const notOnFold = res.notOnFoldNames?.length ? ` ${t("Edit.autofitNotOnFold").replace("{names}", res.notOnFoldNames.join(", "))}` : "";
    const done = res.unplacedNames.length > 0
      ? t("Edit.autofitPartial").replace("{n}", String(res.placedCount)).replace("{names}", res.unplacedNames.join(", "))
      : t(res.placedCount === 1 ? "Edit.autofitDoneOne" : "Edit.autofitDone")
          .replace("{n}", String(res.placedCount))
          .replace("{length}", Engine.formatFabricLength(res.usedLengthPx / (Engine.getFabricArea()?.ppi ?? 96), "up"));
    const short = Engine.getLayoutSummary();
    const more = short && short.moreLength > 0 ? ` ${fabricShort(short)}` : "";
    showToast(done + more + notOnFold, more ? 6000 : undefined);
  };

  content.push(
    el("button", {
      type: "button",
      class: `btn-ghost edit-fabric-nap ${fab.nap ? "active" : ""}`.trim(),
      "aria-pressed": String(!!fab.nap),
      title: t("Edit.napTitle"),
      onclick: () => change(() => {
        fab.nap = !fab.nap;
      }),
    }, [icon("south"), t("Edit.nap")]),
    el("button", {
      type: "button",
      class: `btn-ghost edit-fabric-folded ${fab.folded ? "active" : ""}`.trim(),
      "aria-pressed": String(!!fab.folded),
      title: t("Edit.foldedTitle"),
      onclick: () => change(() => {
        fab.folded = !fab.folded;
        Engine.syncLayoutCopies();
      }),
    }, [icon("flip"), t("Edit.folded")]),
    size("gap"),
    el("button", {
      type: "button",
      class: "btn-primary edit-autofit",
      title: t("Edit.autofitTitle"),
      onclick: fit,
    }, [icon("auto_awesome_mosaic"), t("Edit.autofit")]),
  );

  const summary = Engine.getLayoutSummary();
  if (summary) {
    content.push(
      summary.moreLength > 0
        ? el("span", { class: "edit-fabric-warn", role: "alert" }, [warningIcon(), fabricShort(summary)])
        : el("span", { class: "edit-fabric-used" }, [
            t("Edit.fabricUsed")
              .replace("{used}", Engine.formatFabricLength(summary.usedLength, "up"))
              .replace("{left}", Engine.formatFabricLength(summary.leftLength, "down")),
          ]),
    );
    if (summary.offNames.length > 0) {
      content.push(
        el("span", { class: "edit-fabric-warn", role: "alert" }, [
          warningIcon(),
          tCount("Edit.notOnFabric", summary.offNames.length).replace("{names}", summary.offNames.join(", ")),
        ]),
      );
    }
  }
}
