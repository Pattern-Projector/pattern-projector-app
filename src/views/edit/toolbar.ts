/**
 * The edit view's rail and top toolbar, in the project view's style: the tools on the rail
 * (filled while on), the tool's options along the top, the unique-to-edit panel in a drawer from
 * the right (src/views/edit/drawer.ts).
 */
import { grainDirectionText, renderLineChip } from "@/views/edit/line-chip";
import { setAlterGrainHovered } from "@/views/edit/cutting";
import { state } from "@/state";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { canDeleteForTool, deleteForTool } from "@/views/edit/delete";
import { renderDropdown } from "@/components/dropdown";
import { renderButton } from "@/components/button";
import { renderToolbarGroup } from "@/components/toolbar";
import { renderStepper } from "@/components/stepper";
import { renderSegmentedControl } from "@/components/segmented-control";
import { syncSeamSideLabels } from "./seam-labels";
import { isRailHorizontal } from "@/components/header";
import { withShortcut, type ShortcutId } from "@/lib/shortcuts";
import "@/components/toolbar/index.css";
import "@/components/stepper/index.css";
import { icon, type IconName } from "@/lib/icons";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { renderSelectionChip } from "@/components/selection-chip";
import { isFindPiecesWizardActive, renderFindPiecesWizard } from "@/views/edit/find-pieces";
import { isJoiningPieces, renderJoinPiecesToolbar } from "@/views/edit/join-pieces";
import { saveButton, undoRedoButtons } from "@/views/edit/undo-redo";
import { anchoredPopover } from "@/components/anchored-popover";
import { listedPieces, showOpenStepAmount } from "@/views/edit/drawer-alterations";
import { buildPieceAlterationMenuItems, openMenuPopover } from "@/views/edit/drawer";

type Tool = Engine.EditSettings["activeTool"];
type SelectMode = "pointer" | "rect" | "lasso" | "style";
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
  /** Pans and zooms to show this part of the canvas. */
  showRect?: (rect: paper.Rectangle) => void;
  /** Whether there are unsaved edits to the pattern. */
  isDirty?: boolean;
}

function railButton(opts: { icon: IconName | (() => SVGElement | HTMLElement); title: string; label?: string; active?: boolean; disabled?: boolean; className?: string; onclick: () => void; iconStyle?: string }) {
  const glyph = typeof opts.icon === "string"
    ? icon(opts.icon, { ...(opts.iconStyle ? { style: opts.iconStyle } : {}) })
    : opts.icon();
  return renderButton({
    variant: "ghost",
    className: opts.className,
    icon: glyph,
    title: opts.title,
    label: opts.label,
    active: opts.active,
    disabled: opts.disabled,
    onclick: opts.onclick,
  });
}


function isAlterReady(): boolean {
  const alter = AlterEngine.alterState;
  const isSlash = alter.mode === "slash_spread";
  const isSeam = alter.mode === "add_seam";
  const princess = !isSlash && !isSeam && AlterEngine.isPrincess(alter.bustPatternType);
  // A slash and spread of 0 changes nothing, so it isn't a step.
  return isSlash
    ? alter.slashStart !== null && alter.slashEnd !== null && alter.spreadAmount > 0
    : isSeam
      ? AlterEngine.seamSplitsPiece()
      : !princess || !!alter.cfAlteredLayerName;
}

/** Cancel and Apply for an alteration, at the start of the toolbar where its options are. */
function alterModeButtons(actions: EditActions): HTMLElement {
  const alter = AlterEngine.alterState;
  const isCommitSpread = alter.mode === "slash_spread" || alter.mode === "add_seam";
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  return renderToolbarGroup([
    renderButton({
      variant: "ghost",
      className: "edit-alter-cancel",
      icon: "close",
      text: t("Common.cancel"),
      title: withShortcut(t("Common.cancel"), "cancel"),
      onclick: () => {
        AlterEngine.cancelAlteration();
        redraw();
      },
    }),
    renderButton({
      variant: "primary",
      className: "edit-alter-apply",
      icon: "check",
      text: t("Common.apply"),
      disabled: !isAlterReady(),
      onclick: () => {
        if (isCommitSpread) AlterEngine.commitAlteration();
        else AlterEngine.commitBustAlteration();
        redraw();
      },
    }),
  ], "edit-mode-buttons");
}

/** The rail: the tools (filled while on), then Delete. */
export function renderEditRail(actions: EditActions, _drawerOpen?: boolean, _isDirty?: boolean) {
  const active = Engine.settings.activeTool;

  // Paths (the Lines tool in the code): pen, points, notches and seam allowance in one tool (always opens to pen).
  const linesOn = Engine.isLinesTool(active);
  type RailTool = "select" | "paths" | "rectangle" | "text" | "stamp" | "guideline";
  // No tool is on while an alteration is being set up.
  const current: RailTool | null =
    active === "select" ? "select"
    : linesOn ? "paths"
    : active === "rectangle" || active === "text" || active === "stamp" || active === "guideline" ? active
    : null;
  const toolOption = (value: RailTool, iconName: IconName, name: string, shortName: string, shortcut: ShortcutId | null, className: string) => ({
    value,
    icon: iconName,
    label: name,
    title: shortcut ? withShortcut(name, shortcut) : name,
    text: shortName,
    className: `btn-edit-tool ${className}`,
  });
  const tools = renderSegmentedControl<RailTool>({
    options: [
      toolOption("select", "near_me", t("Edit.select"), t("Edit.select"), "editSelect", "btn-edit-select"),
      toolOption("paths", "polygon", t("Edit.paths"), t("Edit.paths"), null, "btn-edit-lines"),
      toolOption("rectangle", "crop_square", t("Core.rectangle"), t("Core.rectangle"), "rectangle", "btn-edit-rectangle"),
      toolOption("text", "title", t("Core.text"), t("Core.text"), "text", "btn-edit-text"),
      toolOption("stamp", "approval", t("Edit.stamps"), t("Edit.stampsShort"), "editStamps", "btn-edit-stamp"),
      toolOption("guideline", "straighten", t("Core.measure"), t("Core.measure"), "editMeasure", "btn-edit-measure btn-edit-guideline"),
    ],
    value: current,
    onChange: (tool) => actions.setTool(tool === "paths" ? "trace" : tool),
    // Pressing the tool that's on goes back to Select.
    onReselect: () => actions.setTool("select"),
    ariaLabel: t("Edit.tools"),
    orientation: isRailHorizontal() ? "horizontal" : "vertical",
  });

  // One Delete for every tool: what it deletes depends on the tool (see delete.ts).
  const deleteAction = el("div", { class: "toolbar-group" }, [
    railButton({
      icon: "delete",
      title: withShortcut(t("Common.delete"), "delete"),
      label: t("Common.delete"),
      className: "btn-edit-delete",
      disabled: !canDeleteForTool(),
      onclick: () => {
        const redraw = () => {
          actions.refresh();
          actions.refreshCanvas();
        };
        if (deleteForTool(redraw)) {
          redraw();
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
      { value: "rect", icon: "rect_select", label: t("Edit.rectSelect"), text: t("Core.rectangle") },
      { value: "lasso", icon: "lasso_select", label: t("Edit.lasso"), text: t("Edit.lassoShort") },
      // Lines and texts, not points: a point has no style.
      ...(kind === "items" ? [{ value: "style" as const, icon: "select_styles" as const, label: t("Edit.styleSelect"), text: t("ShowHide.style") }] : []),
    ],
    value,
    onChange,
    ariaLabel: t("Edit.selectWith"),
  });
}

function iconButton(opts: { iconStyle?: string; icon: IconName; title: string; label?: string; disabled?: boolean; active?: boolean; danger?: boolean; className?: string; onclick: () => void }) {
  return renderButton({
    variant: "ghost",
    iconOnly: true,
    className: `${opts.className ?? ""} ${opts.danger ? "danger" : ""}`.trim(),
    icon: icon(opts.icon, { ...(opts.iconStyle ? { style: opts.iconStyle } : {}) }),
    title: opts.title,
    label: opts.label,
    active: opts.active,
    disabled: opts.disabled,
    onclick: () => {
      if (!opts.disabled) opts.onclick();
    },
  });
}

function selectedItems(): paper.Item[] {
  const items = Engine.paperScope?.project?.selectedItems.filter((item) => item.name !== "fabricBoundary" && !item.data?.isHelper) || [];
  if (items.length > 0) return items;
  if ((Engine.settings.activeTool === "trace" || Engine.settings.activeTool === "node") && Engine.selectedPathForHandles && Engine.selectedPathForHandles.isInserted()) {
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

/** The Lines tool's modes: what a tap does (points, waypoints and lines can be dragged in the Pen). */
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
      option("node", "points", "Edit.points", "editPoints"),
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
  // The pieces the drawer lists.
  const pieces = listedPieces();
  const inPieces = new Set(picked.map((i) => i.layer?.name).filter((n): n is string => !!n));
  const current = inPieces.size === 1 ? [...inPieces][0] : "";
  const choice = renderDropdown(
    [
      {
        value: NEW_PIECE,
        label: () => el("span", { class: "edit-new-piece-option" }, [icon("add_piece"), t("Edit.newPiece")]),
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
    undefined,
    undefined,
    "piece",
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

function snapAngleButton(actions: EditActions): HTMLElement {
  const active = Engine.isSnapAngle();
  return textButton({
    icon: "snap_angle",
    text: t("Edit.snapAngle"),
    title: t("Edit.snapAngleTitle"),
    active,
    className: "edit-snap-angle",
    onclick: () => {
      Engine.setSnapAngle(!active);
      actions.refresh();
    },
  });
}

function renderPieceAssignmentControls(picked: paper.Item[], actions: EditActions, content: HTMLElement[]): void {
  if (newPieceName !== null && picked.length > 0) {
    content.push(newPieceField(actions));
  } else {
    newPieceName = null;
    if (picked.length > 0) content.push(pieceChoice(picked, actions));
  }
}

function renderNodePositionControls(actions: EditActions, content: HTMLElement[]): void {
  const selectedNodes = Engine.selectedNodePositions();
  if (selectedNodes.length === 0) return;
  const s = Engine.settings;
  const unit: "in" | "cm" = s.nodeUnit === "cm" ? "cm" : "in";
  const avg = {
    x: selectedNodes.reduce((sum, n) => sum + n.x, 0) / selectedNodes.length,
    y: selectedNodes.reduce((sum, n) => sum + n.y, 0) / selectedNodes.length,
  };
  const toggleUnit = () => {
    s.nodeUnit = unit === "in" ? "cm" : "in";
    Engine.saveSettings();
    actions.refresh();
  };
  const step = unit === "in" ? 0.125 : 0.1;
  const position = (axis: "x" | "y") => {
    const stepper = renderStepper(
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
    );
    stepper.querySelector("input")?.setAttribute("aria-label", axis === "x" ? "X" : "Y");
    return stepper;
  };
  content.push(position("x"), position("y"));
}

export function renderEditToolbar(actions: EditActions): HTMLElement {
  const s = Engine.settings;
  syncSeamSideLabels();
  const content: HTMLElement[] = [];
  if (s.activeTool !== "select" && s.activeTool !== "trace" && s.activeTool !== "node") newPieceName = null;

  // Lines: which mode, before the mode's own options.
  if (Engine.isLinesTool(s.activeTool)) content.push(linesModeControl(s.activeTool, actions));

  if (isFindPiecesWizardActive()) {
    // Splitting into pieces: its choices and Cancel and Split, along the top like any tool's.
    content.push(renderFindPiecesWizard(actions));
  } else if (isJoiningPieces()) {
    // Joining pieces from a piece's menu: Cancel, and Join with how many are picked.
    content.push(renderJoinPiecesToolbar(actions));
  } else if (s.activeTool === "select" && Engine.getSelectedCopy()) {
    renderCopyControls(Engine.getSelectedCopy()!, actions, content);
  } else if (s.activeTool === "select") {
    const picked = selectedItems();
    const hasSelection = picked.length > 0;
    // How many things are picked: lines (and texts, stamps…), or a whole piece.
    const count = hasSelection ? Engine.getTopLevelItems(picked).length : Engine.isPiecePicked() ? 1 : 0;
    content.push(
      selectModeControl(s.selectTool ?? "pointer", (mode) => {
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
              buildPieceAlterationMenuItems(layer, () => {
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
    if (hasSelection) renderPieceAssignmentControls(picked, actions, content);
    else newPieceName = null;
  } else if (s.activeTool === "node") {
    content.push(
      selectModeControl(s.nodeSelectTool ?? "pointer", (mode) => {
        s.nodeSelectTool = mode === "lasso" || mode === "rect" ? mode : "pointer";
        Engine.saveSettings();
        actions.refresh();
      }, "nodes"),
      selectMoreButton(actions),
    );
    if (Engine.selectedNodeCount() > 0) {
      content.push(renderSelectionChip(Engine.selectedNodeCount(), () => {
        Engine.setSelectedWaypoint(null);
        Engine.clearSelectedSegmentsForHandles();
        Engine.setSelectMore(false);
        Engine.updatePathHandles(Engine.selectedPathForHandles);
        actions.refresh();
        actions.refreshCanvas();
      }));
    }
    const openPath = Engine.getActiveNodeOpenPath();
    if (openPath) {
      renderOpenPathControls(openPath, actions, content);
    }
    renderPieceAssignmentControls(selectedItems(), actions, content);
    renderNodePositionControls(actions, content);
  } else if (s.activeTool === "trace") {
    content.push(snapAngleButton(actions));
    if (!Engine.activeTracePath) {
      const openPath = Engine.getActiveNodeOpenPath();
      if (openPath) {
        renderOpenPathControls(openPath, actions, content);
      }
      renderPieceAssignmentControls(selectedItems(), actions, content);
      renderNodePositionControls(actions, content);
    }
  } else if (s.activeTool === "rectangle") {
    renderRectangleControls(actions, content);
  } else if (currentPatternTool()) {
    renderPatternControls(actions, content);
  } else if (s.activeTool === "alter" && AlterEngine.alterState.mode !== "none") {
    renderAlterControls(actions, content);
    content.unshift(alterModeButtons(actions));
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
 * Redo and Save beside it, in a row in the top right below the toolbar while the drawer's closed. It has grab
 * handles at each end, to move it out of the way. */
export function renderDrawerToggle(actions: EditActions): HTMLElement {
  const toggle = el("div", { class: "edit-drawer-toggle" }, [
    ...undoRedoButtons(actions.undo, actions.redo),
    saveButton(actions.save, !!actions.isDirty),
    iconButton({
      icon: "view_sidebar",
      title: t("Edit.pieces"),
      label: t("Edit.pieces"),
      className: "btn-edit-drawer",
      onclick: actions.toggleDrawer,
    }),
  ]);
  makeFloatingDraggable(toggle, {
    id: "edit-drawer-toggle",
    orientation: "horizontal",
  });
  return toggle;
}

// ---- Draw: the rectangle ----

const PX_PER: Record<"in" | "cm", number> = { in: 96, cm: 96 / 2.54 };
const round2 = (n: number) => Math.round(n * 100) / 100;

function textButton(opts: { icon?: IconName; text: string; title?: string; primary?: boolean; active?: boolean; disabled?: boolean; className?: string; onclick: () => void }) {
  return renderButton({
    variant: opts.primary ? "primary" : "ghost",
    className: opts.className,
    icon: opts.icon,
    text: opts.text,
    ...(opts.title ? { title: opts.title } : {}),
    active: opts.active,
    disabled: opts.disabled,
    onclick: () => {
      if (!opts.disabled) opts.onclick();
    },
  });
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
  { value: "add_circle", icon: "stamp_circle_cross", labelKey: "Edit.symbolCirclePlus" },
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
    const sideLabel = path && side >= 0 ? Engine.seamSideLetter(Engine.seamSideNumber(path, side)) : "SA";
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
      prefix: sideLabel,
    });
    stepper.querySelector("input")?.setAttribute("aria-label", side >= 0 ? `${t("Edit.seamAllowance")} ${sideLabel}` : t("Edit.seamAllowance"));
    content.push(stepper);
    // Per piece: the line drawn is the stitching line (allowance added outside), or the cut line (taken off inside).
    if (path) {
      content.push(renderSegmentedControl<Engine.SeamDirection>({
        options: [
          { value: "add", label: t("Common.add") },
          { value: "remove", label: t("Common.remove") },
        ],
        value: Engine.seamDirectionOf(path),
        onChange: (direction) => {
          Engine.setSeamDirection(direction);
          redraw();
        },
        ariaLabel: t("Edit.seamAllowance"),
        className: "edit-seam-direction",
      }));
    }
    // Hide the line drawn (the allowance line stays), or let the allowance line go as a line of its own.
    if (path) {
      const hidden = Engine.drawnLineHidden(path);
      content.push(
        iconButton({
          icon: hidden ? "visibility_off" : "visibility",
          title: hidden ? t("Common.show") : t("Common.hide"),
          label: hidden ? t("Common.show") : t("Common.hide"),
          className: "edit-seam-hide",
          onclick: () => {
            Engine.toggleDrawnLineHidden();
            redraw();
          },
        }),
        iconButton({
          icon: "call_split",
          title: t("Edit.seamDetach"),
          label: t("Edit.seamDetach"),
          className: "edit-seam-detach",
          onclick: () => {
            Engine.detachSeamLine();
            redraw();
          },
        }),
      );
    }
    // Back to one allowance for every side, undoing any set on its own.
    if (path && Engine.seamSidesDiffer()) {
      content.push(iconButton({
        icon: "link",
        title: t("Edit.seamResetSides"),
        label: t("Edit.seamResetSides"),
        className: "edit-seam-link",
        onclick: () => {
          Engine.linkSeamSides();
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
    // Apply is ready once there's an amount. Set here, not by drawing the toolbar again, so the
    // field being typed in stays as it is.
    const apply = document.querySelector<HTMLButtonElement>(".edit-alter-apply");
    if (apply) apply.disabled = !isAlterReady();
    showOpenStepAmount();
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
    );
    // A lengthen or shorten is always spread evenly: only a slash and spread can pivot.
    if (!alter.lengthen) {
      content.push(renderSegmentedControl<"pivot" | "parallel">({
        options: [
          { value: "pivot", text: t("Edit.pivotShort"), label: t("Edit.pivot") },
          { value: "parallel", text: t("Edit.parallelShort"), label: t("Edit.parallel") },
        ],
        value: alter.spreadType === "parallel" ? "parallel" : "pivot",
        onChange: (v) => {
          alter.spreadType = v;
          // A pivot doesn't go by the grainline: no line is picked for it.
          if (v === "pivot") alter.pickingGrain = false;
          applySlash();
          actions.refresh();
          actions.refreshCanvas();
        },
        ariaLabel: t("Edit.spreadType"),
        className: "edit-alter-spread-type",
      }));
    }
    // The grainline and Along grain, for an even spread: a pivot turns about its hinge whichever way the grain runs.
    if (alter.spreadType === "parallel") {
      // The piece's grainline, or one picked on the piece if it has none yet.
      const known = alter.grainAngle !== null;
      // As in a piece's panel: select it to pick another line, then select the line on the piece.
      const grainChip = renderLineChip({
        kind: "grain",
        label: t("Core.grainline"),
        status: alter.pickingGrain
          ? t("Edit.tapGrainline")
          : alter.grainAngle !== null
            ? grainDirectionText({ a: { x: 0, y: 0 }, b: { x: Math.cos((alter.grainAngle * Math.PI) / 180), y: Math.sin((alter.grainAngle * Math.PI) / 180) } })
            : t("Edit.lineNotSet"),
        missing: !known && !alter.pickingGrain,
        picking: alter.pickingGrain,
        title: t("Edit.pickGrainTitle"),
        onToggle: () => {
          alter.pickingGrain = !alter.pickingGrain;
          actions.refresh();
          actions.refreshCanvas();
        },
        onHover: (on) => {
          setAlterGrainHovered(on);
          actions.refreshCanvas();
        },
      });
      grainChip.classList.add("edit-alter-grain");
      content.push(grainChip);
      // Whether the spread goes along that line, and the cut snaps square or level to it.
      // With no grainline yet, it starts picking one: once picked, the spread goes along it.
      content.push(textButton({
        text: t("Edit.alongGrain"),
        title: t("Edit.alongGrainTitle"),
        active: known && alter.alongGrain,
        className: "edit-alter-along-grain",
        onclick: () => {
          if (known) {
            alter.alongGrain = !alter.alongGrain;
            applySlash();
          } else {
            alter.pickingGrain = !alter.pickingGrain;
          }
          actions.refresh();
          actions.refreshCanvas();
        },
      }));
    }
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
      ...(princess
        ? centreFrontControls(redraw)
        : [
            renderSegmentedControl<"waist" | "below">({
              options: [
                { value: "waist", text: t("Bust.endsAtWaistShort"), label: t("Bust.endsAtWaist") },
                { value: "below", text: t("Bust.belowWaistShort"), label: t("Bust.belowWaist") },
              ],
              value: alter.bustEndsAtWaist ? "waist" : "below",
              onChange: (v) => {
                AlterEngine.setBustEndsAtWaist(v === "waist");
                redraw();
              },
              ariaLabel: t("Bust.pieceLength"),
              className: "edit-bust-ends-at-waist",
            }),
          ]),
      alterDirection(
        { text: t("Edit.fbaShort"), label: t("Edit.fba") },
        { text: t("Edit.sbaShort"), label: t("Edit.sba") },
        () => {
          applyBust();
          actions.refresh();
        },
      ),
      alterAmount(applyBust, redraw),
      ...(princess && alter.spreadDirection === "remove" ? [princessOverlap(applyBust, redraw)] : []),
      sa,
    );
  }
}

/** A copy picked on a fabric: which it is, and turning it over, turning it, or going to its piece. */
function renderCopyControls(copy: paper.Group, actions: EditActions, content: HTMLElement[]) {
  content.push(
    el("span", { class: "edit-copy-name" }, [`${copy.name} · ${Engine.fabricName(copy.data.layoutFabric)}`]),
    iconButton({ icon: "flip", title: withShortcut(t("Common.flipHorizontal"), "flipH"), label: t("Common.flipH"), className: "btn-edit-flip-h", onclick: actions.flipH }),
    iconButton({ icon: "rotate_right", title: withShortcut(t("Common.rotateRight"), "rotateCW"), label: t("Common.rotate"), className: "btn-edit-rotate", onclick: actions.rotate }),
    iconButton({
      icon: "near_me",
      title: t("Edit.goToPiece"),
      label: t("Edit.goToPiece"),
      className: "edit-copy-piece",
      onclick: () => {
        const piece = Engine.pieceOfCopy(copy);
        if (!piece) return;
        Engine.setSelectedCopy(null);
        Engine.setSelectedFabric(null);
        piece.activate();
        Engine.settings.activeLayerName = piece.name;
        Engine.setPiecePicked(true);
        const bounds = Engine.getLayerContentBounds(piece);
        if (bounds) actions.showRect?.(bounds.expand(bounds.width * 0.5, bounds.height * 0.5));
        Engine.updateLayoutSelectionBoxes();
        actions.refresh();
        actions.refreshCanvas();
      },
    }),
  );
}
