/**
 * The edit view's rail and top toolbar, in the project view's style: the tools on the rail
 * (filled while on), the tool's options along the top, the unique-to-edit panel in a drawer from
 * the right (src/views/edit/drawer.ts).
 */
import { state } from "@/state";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { canDeleteForTool, deleteForTool } from "@/views/edit/delete";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import { renderSegmentedControl } from "@/components/segmented-control";
import { withShortcut } from "@/lib/shortcuts";
import "@/components/toolbar/index.css";
import "@/components/stepper/index.css";
import { icon, type IconName } from "@/lib/icons";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";

type Tool = Engine.EditSettings["activeTool"];
type SelectMode = "pointer" | "lasso";
/** The drawing tools, as the project view's drafting names them. */
type DrawTool = "rectangle" | "trace" | "text";
const DRAW_TOOLS: DrawTool[] = ["rectangle", "trace", "text"];
const isDrawTool = (tool: Tool): tool is DrawTool => (DRAW_TOOLS as Tool[]).includes(tool);
/** The pattern tools: notches, seam allowance and stamps. */
type PatternTool = "notch" | "seam_allowance" | "stamp";
function currentPatternTool(): PatternTool | null {
  const tool = Engine.settings.activeTool;
  return tool === "notch" || tool === "seam_allowance" || tool === "stamp" ? tool : null;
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


/** The rail: the tools (filled while on), Delete, then Save. */
export function renderEditRail(actions: EditActions, drawerOpen?: boolean, isDirty?: boolean) {
  const dirty = isDirty ?? actions.isDirty ?? false;
  const active = Engine.settings.activeTool;

  const toolButton = (value: Tool, icon: IconName | (() => SVGElement | HTMLElement), title: string, label: string, className: string) =>
    railButton({
      icon,
      title,
      label,
      active: active === value,
      className: `btn-edit-tool ${className}`,
      // Pressing the tool that's on goes back to Move.
      onclick: () => {
        actions.setTool(active === value && value !== "select" ? "select" : value);
      },
    });

  const tools = el("div", { class: "toolbar-group edit-rail-tools", role: "group", "aria-label": t("Edit.tools") }, [
    toolButton("select", "near_me", withShortcut(t("Edit.move"), "editMove"), t("Edit.move"), "btn-edit-select"),
    toolButton("node", "polyline", withShortcut(t("Edit.node"), "editPoints"), t("Edit.node"), "btn-edit-node"),
    toolButton("trace", "pen", withShortcut(t("Edit.pen"), "line"), t("Edit.pen"), "btn-edit-pen"),
    toolButton("rectangle", "crop_square", withShortcut(t("Core.rectangle"), "rectangle"), t("Core.rectangle"), "btn-edit-rectangle"),
    toolButton("text", "title", withShortcut(t("Core.text"), "text"), t("Core.text"), "btn-edit-text"),
  ]);
  // Marks for sewing (notches, stamps, seam allowance) and measuring, set apart from the drawing tools.
  const markTools = el("div", { class: "toolbar-group edit-rail-tools", role: "group", "aria-label": t("Edit.tools") }, [
    toolButton("notch", "notch", withShortcut(t("Edit.notch"), "editNotch"), t("Edit.notch"), "btn-edit-notch"),
    toolButton("stamp", "approval", withShortcut(t("Edit.stamps"), "editStamps"), t("Edit.stampsShort"), "btn-edit-stamp"),
    toolButton("seam_allowance", "select_all", withShortcut(t("Edit.seamAllowance"), "editSeamAllowance"), t("Edit.seamShort"), "btn-edit-seam"),
    toolButton("guideline", "straighten", withShortcut(t("Core.measure"), "editMeasure"), t("Core.measure"), "btn-edit-measure btn-edit-guideline"),
  ]);

  // One Delete for every tool: what it deletes depends on the tool (see delete.ts).
  const deleteAction = el("div", { class: "toolbar-group" }, [
    railButton({
      icon: "delete",
      title: withShortcut(t("Edit.delete"), "delete"),
      label: t("Edit.delete"),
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

  const saveActions = el("div", { class: "toolbar-group" }, [
    railButton({
      icon: "save",
      title: withShortcut(t("Edit.save"), "save"),
      label: t("Edit.saveLabel"),
      className: `btn-edit-save ${dirty ? "is-dirty" : ""}`.trim(),
      onclick: actions.save,
    }),
  ]);

  state.headerToolbar = el("div", { class: "rail-toolbar edit-rail" }, [tools, markTools, deleteAction, saveActions]);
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
  return Engine.paperScope?.project?.selectedItems.filter((item) => item.name !== "fabricBoundary" && !item.data?.isHelper) || [];
}

/** The top toolbar: the active tool's options, then a hint about what to do. */
export function renderEditToolbar(actions: EditActions): HTMLElement {
  const s = Engine.settings;
  const content: HTMLElement[] = [];
  let hint = "";

  if (s.activeTool === "select") {
    const hasSelection = selectedItems().length > 0;
    content.push(
      selectModeControl(s.selectTool === "lasso" ? "lasso" : "pointer", (mode) => {
        s.selectTool = mode;
        Engine.saveSettings();
        actions.refresh();
      }, "items"),
      iconButton({
        icon: "content_copy",
        title: withShortcut(t("Edit.duplicate"), "duplicate"),
        label: t("Edit.duplicate"),
        className: "edit-duplicate",
        disabled: !hasSelection,
        onclick: () => {
          Engine.duplicateSelection();
          actions.refresh();
          actions.refreshCanvas();
        },
      }),
    );
    content.push(
      iconButton({ icon: "rotate_right", title: withShortcut(t("Edit.rotate"), "rotateCW"), label: t("Edit.rotateLabel"), className: "btn-edit-rotate", onclick: actions.rotate }),
      iconButton({ icon: "flip", title: withShortcut(t("Edit.flipH"), "flipH"), label: t("Core.flipH"), className: "btn-edit-flip-h", onclick: actions.flipH }),
      iconButton({ icon: "flip", title: withShortcut(t("Edit.flipV"), "editFlipV"), label: t("Core.flipV"), className: "btn-edit-flip-v", onclick: actions.flipV, iconStyle: "transform: rotate(90deg)" }),
    );
    // Move what's selected to another piece (or a new one).
    const activeLayer = Engine.getActiveLayer();
    const others = Engine.paperScope?.project?.layers.filter((l) => l.name !== "Background" && l !== activeLayer) || [];
    const moveTo = renderDropdown(
      [{ label: t("Edit.newPiece"), value: "new" }, ...others.map((l) => ({ label: l.name, value: l.name }))],
      t("Edit.moveTo"),
      (val: string) => {
        if (!val || val === t("Edit.moveTo")) return;
        Engine.moveSelectionToGroup(val);
        actions.refresh();
        actions.refreshCanvas();
      },
    );
    if (!hasSelection) moveTo.classList.add("is-disabled");
    content.push(moveTo);
    hint = hasSelection ? t("Edit.hintMoveSelected") : t("Edit.hintMove");
  } else if (s.activeTool === "node") {
    const selectedNodes = Engine.getSelectedSegmentsForHandles();
    const hasPath = !!Engine.selectedPathForHandles || selectedItems().some((i) => i.className === "Path" || i.className === "CompoundPath");
    content.push(
      selectModeControl(s.nodeSelectTool === "lasso" ? "lasso" : "pointer", (mode) => {
        s.nodeSelectTool = mode;
        Engine.saveSettings();
        actions.refresh();
      }, "nodes"),
      iconButton({
        icon: "add_circle",
        title: t("Edit.addPoint"),
        label: t("Edit.addPointLabel"),
        active: !!s.isAddingPoint,
        disabled: !hasPath,
        onclick: () => {
          s.isAddingPoint = !s.isAddingPoint;
          Engine.saveSettings();
          actions.refresh();
          actions.refreshCanvas();
        },
      }),
    );

    const openPath = Engine.getActiveNodeOpenPath();
    if (openPath) {
      const hasStart = openPath.arrowMode === "start" || openPath.arrowMode === "both";
      const hasEnd = openPath.arrowMode === "end" || openPath.arrowMode === "both";
      content.push(
        iconButton({
          icon: hasStart ? "arrow_back" : "horizontal_rule",
          title: hasStart ? t("Edit.startArrowOn") : t("Edit.startLine"),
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
          title: hasEnd ? t("Edit.endArrowOn") : t("Edit.endLine"),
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
            (val) => {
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
            { unit, onToggleUnit: toggleUnit, prefix: axis === "x" ? "X" : "Y" },
          ),
        ]);
      content.push(position("x"), position("y"));
    }
    hint = !hasPath ? t("Edit.hintNode") : s.isAddingPoint ? t("Edit.hintAddPoint") : t("Edit.hintNodeSelected");
  } else if (isDrawTool(s.activeTool)) {
    hint = renderDrawControls(actions, content);
  } else if (s.activeTool === "guideline") {
    hint = renderGuidelineControls();
  } else if (currentPatternTool()) {
    hint = renderPatternControls(actions, content);
  } else if (s.activeTool === "layout") {
    hint = renderLayoutControls();
  } else if (s.activeTool === "alter" && AlterEngine.alterState.mode !== "none") {
    hint = renderAlterControls(actions, content);
  }

  if (hint) content.push(el("span", { class: "drafting-hint" }, [hint]));

  const scroll = el("div", { class: "toolbar-menu-content" }, content);

  return el("div", { class: "app-toolbar edit-toolbar" }, [
    el("div", { class: "toolbar-section edit-toolbar-tools" }, [scroll]),
  ]);
}

/** The floating button in the top right that opens the drawer (pieces, history, downloads). It has
 * grab handles above and below, to move it out of the way of the toolbar. */
export function renderDrawerToggle(actions: EditActions): HTMLElement {
  const toggle = el("div", { class: "edit-drawer-toggle" }, [
    iconButton({
      icon: "view_sidebar",
      title: t("Edit.showPieces"),
      label: t("Edit.pieces"),
      className: "btn-edit-drawer",
      onclick: actions.toggleDrawer,
    }),
  ]);
  makeFloatingDraggable(toggle, { id: "edit-drawer-toggle", orientation: "vertical" });
  return toggle;
}

// ---- Draw: rectangle, pen and text, as in the project view's drafting toolbar ----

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

/** Rectangle | Pen | Text, then the tool's options; returns the hint. */
function renderDrawControls(actions: EditActions, content: HTMLElement[]): string {
  const s = Engine.settings;
  const tool = s.activeTool as DrawTool;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };

  if (tool === "rectangle") {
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
      return el("div", { class: "control-group" }, [el("label", {}, [which === "w" ? t("Header.width") : t("Header.height")]), stepper]);
    };
    content.push(side("w"), side("h"));
    return rect ? t("Edit.hintRectSelected") : t("Edit.hintRect");
  }

  if (tool === "trace") {
    const path = Engine.activeTracePath;
    const count = path?.segments.length ?? 0;

    if (count > 0) {
      content.push(
        iconButton({
          icon: "undo",
          title: t("Edit.undoPoint"),
          label: t("Edit.undoPoint"),
          onclick: () => {
            Engine.deleteLastTracePoint();
            redraw();
          },
        }),
        iconButton({
          icon: "crop_square",
          title: count < 3 ? t("Edit.closeShapeNeeds") : t("Edit.closeShape"),
          label: t("Edit.closeLabel"),
          disabled: count < 3,
          onclick: () => {
            if (!Engine.activeTracePath) return;
            Engine.activeTracePath.closed = true;
            const finished = Engine.finishActiveTrace();
            actions.setTool("node");
            if (finished) {
              Engine.updatePathHandles(finished);
            }
            redraw();
          },
        }),
        iconButton({
          icon: "close",
          title: t("Edit.cancelLine"),
          label: t("Edit.cancel"),
          onclick: () => {
            Engine.cancelActiveTrace();
            redraw();
          },
        }),
        textButton({
          text: t("Edit.done"),
          title: withShortcut(t("Edit.done"), "penDone"),
          primary: true,
          className: "edit-pen-done",
          disabled: count < 2,
          onclick: () => {
            const finished = Engine.finishActiveTrace();
            actions.setTool("node");
            if (finished) {
              Engine.updatePathHandles(finished);
            }
            redraw();
          },
        }),
      );
    }

    if (count === 0) return t("Edit.hintPen");
    return count < 3 ? t("Edit.hintPenDrawing") : t("Edit.hintPenClose");
  }

  // Text: what to write (and, picked, what it says). Its size and turn are the handles on the canvas.
  const selected = Engine.getSelectedTextItem();
  const input = el("input", {
    type: "text",
    class: "toolbar-text-input technical-input drafting-text-input edit-text-input",
    value: selected ? selected.content : s.currentText ?? "",
    placeholder: t("Edit.textPlaceholder"),
    "aria-label": t("Edit.textToAdd"),
    autocomplete: "off",
  }) as HTMLInputElement;
  let typing = false;
  input.addEventListener("input", () => {
    s.currentText = input.value;
    const item = Engine.getSelectedTextItem();
    if (item) {
      if (!typing) Engine.pushHistory(t("Edit.historyText"));
      typing = true;
      item.content = input.value;
      actions.refreshCanvas();
    }
    Engine.saveSettings();
  });
  input.addEventListener("change", () => {
    typing = false;
    actions.refresh();
  });
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" || e.key === "Escape") input.blur();
  });
  content.push(input);
  return selected ? t("Edit.hintTextSelected") : t("Edit.hintText");
}

// ---- Measure: drag to measure (a new measurement replaces the last) ----

function renderGuidelineControls(): string {
  return t("Edit.hintMeasure");
}

// ---- Pattern: notches, seam allowance, stamps ----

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

function renderPatternControls(actions: EditActions, content: HTMLElement[]): string {
  const s = Engine.settings;
  const tool = currentPatternTool()!;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };

  if (tool === "notch") {
    const count = renderStepper(s.notchType || 1, 1, 5, (val) => {
      s.notchType = Math.max(1, Math.min(5, Math.round(val)));
      Engine.saveSettings();
    }, 1, false, (v) => String(Math.round(v)));
    count.querySelector("input")?.setAttribute("aria-label", t("Edit.notchCount"));
    content.push(count);
    return Engine.getActiveNotch() ? t("Edit.hintNotchSelected") : t("Edit.hintNotch");
  }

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
    if (path && side >= 0) {
      content.push(iconButton({
        icon: "all_out",
        title: t("Edit.seamBackToAll"),
        label: t("Edit.seamAllSidesShort"),
        onclick: () => {
          Engine.setActiveSeamAllowancePath(Engine.activeSeamAllowancePath, -1);
          redraw();
        },
      }));
    }
    if (path) return side >= 0 ? t("Edit.hintSeamSide") : t("Edit.hintSeamSelected");
    return t("Edit.hintSeam");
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
  return Engine.getSelectedStampItem() ? t("Edit.hintSymbolSelected") : t("Edit.hintSymbol");
}

// ---- Laying out on fabric: its controls are in the drawer's Fabric section ----

function renderLayoutControls(): string {
  const fab = Engine.settings.fabricDimensions;
  return fab.width > 0 && fab.length > 0 ? `${t("Edit.hintLayout")} ${t("Edit.hintLayoutTap")}` : t("Edit.hintLayoutNoFabric");
}

// ---- An alteration being set up (its options are in the drawer): Cancel or Apply ----

function renderAlterControls(actions: EditActions, content: HTMLElement[]): string {
  const alter = AlterEngine.alterState;
  const isSlash = alter.mode === "slash_spread";
  const ready = isSlash ? alter.slashStart !== null && alter.slashEnd !== null : true;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  content.push(
    el("span", { class: "edit-alter-name" }, [
      icon(isSlash ? "call_split" : "tune"),
      isSlash ? t("Edit.slashSpread") : t("Edit.bustAdjustment"),
    ]),
    textButton({
      text: t("Edit.cancel"),
      className: "edit-alter-cancel",
      onclick: () => {
        AlterEngine.cancelAlteration();
        redraw();
      },
    }),
    textButton({
      text: t("Edit.apply"),
      primary: true,
      disabled: !ready,
      className: "edit-alter-apply",
      onclick: () => {
        if (isSlash) AlterEngine.commitAlteration();
        else AlterEngine.commitBustAlteration();
        redraw();
      },
    }),
  );
  if (isSlash) return ready ? t("Edit.hintSlashSet") : t("Edit.hintSlash");
  return t("Edit.hintBustCanvas");
}
