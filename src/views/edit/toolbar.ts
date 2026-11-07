/**
 * The edit view's rail and top toolbar, in the project view's style: the tools on the rail
 * (filled while on), the tool's options along the top, the unique-to-edit panel in a drawer from
 * the right (src/views/edit/drawer.ts).
 */
import { state } from "@/state";
import { el, showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import { renderSegmentedControl } from "@/components/segmented-control";
import { createScrollFade } from "@/components/toolbar/scroll-fade";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { withShortcut, type ShortcutId } from "@/lib/shortcuts";
import "@/components/toolbar/index.css";
import "@/components/stepper/index.css";

type Tool = Engine.EditSettings["activeTool"];
type SelectMode = "pointer" | "lasso" | "box";
/** The drawing tools, as the project view's drafting names them. */
export type DrawTool = "rectangle" | "trace" | "text";
export const DRAW_TOOLS: DrawTool[] = ["rectangle", "trace", "text"];
/** A grainline is drawn with the pen, marked as grain (two taps). */
export const isGrainlineMode = () => Engine.settings.activeTool === "trace" && !!Engine.settings.traceIsGrainline;
export const isDrawTool = (tool: Tool): tool is DrawTool => (DRAW_TOOLS as Tool[]).includes(tool) && !(tool === "trace" && isGrainlineMode());
/** The pattern tools: notches, seam allowance, grainline, symbols, and copies (duplicate, mirror, unfold). */
export type PatternTool = "notch" | "seam_allowance" | "grainline" | "stamp" | "duplicate";
export function currentPatternTool(): PatternTool | null {
  const tool = Engine.settings.activeTool;
  if (isGrainlineMode()) return "grainline";
  return tool === "notch" || tool === "seam_allowance" || tool === "stamp" || tool === "duplicate" ? tool : null;
}

export interface EditActions {
  setTool: (tool: Tool) => void;
  /** Draw on the rail: the last drawing tool used, or off again. */
  toggleDraw: () => void;
  /** Pattern on the rail: the last pattern tool used, or off again. */
  togglePattern: () => void;
  setPatternTool: (tool: PatternTool) => void;
  undo: () => void;
  redo: () => void;
  flipH: () => void;
  flipV: () => void;
  rotate: () => void;
  toggleDrawer: () => void;
  save: () => void;
  project: () => void;
  /** Redraws the rail and toolbar (after a selection or setting changes). */
  refresh: () => void;
  /** Redraws the pattern. */
  refreshCanvas: () => void;
}

function railButton(opts: { icon: string; title: string; label?: string; active?: boolean; className?: string; onclick: () => void; iconStyle?: string }) {
  return el("button", {
    class: `btn-ghost ${opts.className ?? ""} ${opts.active ? "active" : ""}`.trim(),
    title: opts.title,
    ...(opts.label ? { "data-label": opts.label } : {}),
    "aria-pressed": opts.active === undefined ? undefined : String(opts.active),
    onclick: opts.onclick,
  }, [el("span", { class: "material-symbols-rounded", ...(opts.iconStyle ? { style: opts.iconStyle } : {}) }, [opts.icon])]);
}

/** The rail: turn and flip, the tools, then Save and Project. */
export function renderEditRail(actions: EditActions, drawerOpen?: boolean) {
  const s = Engine.settings;
  const tool = (id: Tool, icon: string, label: string, shortcut: ShortcutId) =>
    railButton({
      icon,
      title: withShortcut(label, shortcut),
      label,
      active: s.activeTool === id,
      className: `btn-edit-tool btn-edit-${id}`,
      onclick: () => (s.activeTool === id && id !== "select" ? actions.setTool("select") : actions.setTool(id)),
    });

  const quickActions = el("div", { class: "toolbar-group" }, [
    railButton({ icon: "rotate_right", title: withShortcut(t("Edit.rotate"), "rotateCW"), label: t("Edit.rotateLabel"), onclick: actions.rotate }),
    railButton({ icon: "flip", title: withShortcut(t("Edit.flipH"), "flipH"), label: "Flip H", onclick: actions.flipH }),
    railButton({ icon: "flip", title: t("Edit.flipV"), label: "Flip V", onclick: actions.flipV, iconStyle: "transform: rotate(90deg)" }),
  ]);

  const tools = el("div", { class: "toolbar-group" }, [
    tool("select", "near_me", t("Edit.move"), "editMove"),
    tool("node", "polyline", t("Edit.node"), "editPoints"),
    // Like the project view's: Draw (rectangle, pen, text) and Guideline.
    railButton({
      icon: "gesture",
      title: withShortcut(t("Core.draft") || "Drafting", "drafting"),
      label: t("Edit.draw"),
      active: isDrawTool(s.activeTool),
      className: "btn-edit-tool btn-edit-draw",
      onclick: actions.toggleDraw,
    }),
    tool("guideline", "square_foot", t("Core.guideline") || "Guideline", "guideline"),
    // Edit's own: notches, seam allowance, grainline, symbols, copies.
    railButton({
      icon: "apparel",
      title: t("Edit.patternTools"),
      label: t("Edit.patternLabel"),
      active: currentPatternTool() !== null,
      className: "btn-edit-tool btn-edit-pattern",
      onclick: actions.togglePattern,
    }),
  ]);

  const saveActions = el("div", { class: "toolbar-group" }, [
    railButton({ icon: "save", title: withShortcut(t("Edit.save"), "save"), label: t("Edit.saveLabel"), className: "btn-edit-save", onclick: actions.save }),
    railButton({ icon: "videocam", title: t("Edit.project"), label: t("Edit.projectLabel"), className: "btn-edit-project", onclick: actions.project }),
  ]);

  state.headerToolbar = el("div", { class: "rail-toolbar edit-rail" }, [quickActions, tools, saveActions]);
  state.headerActions = [];
}

function selectModeControl(value: SelectMode, onChange: (mode: SelectMode) => void, kind: "items" | "nodes") {
  return renderSegmentedControl<SelectMode>({
    options: [
      { value: "pointer", icon: "arrow_selector_tool", label: kind === "items" ? t("Edit.pointerItems") : t("Edit.pointerNodes"), text: t("Edit.pointer") },
      { value: "lasso", icon: "gesture", label: t("Edit.lasso"), text: t("Edit.lassoShort") },
      { value: "box", icon: "highlight_alt", label: t("Edit.box"), text: t("Edit.boxShort") },
    ],
    value,
    onChange,
    ariaLabel: t("Edit.selectWith"),
  });
}

function iconButton(opts: { icon: string; title: string; label?: string; disabled?: boolean; active?: boolean; danger?: boolean; className?: string; onclick: () => void }) {
  return el("button", {
    class: `btn-ghost icon-only ${opts.className ?? ""} ${opts.danger ? "danger" : ""} ${opts.active ? "active" : ""}`.trim(),
    title: opts.title,
    ...(opts.label ? { "data-label": opts.label } : {}),
    disabled: !!opts.disabled,
    ...(opts.active === undefined ? {} : { "aria-pressed": String(opts.active) }),
    onclick: () => {
      if (!opts.disabled) opts.onclick();
    },
  }, [el("span", { class: "material-symbols-rounded" }, [opts.icon])]);
}

function historyButtons(actions: EditActions) {
  return [
    iconButton({ icon: "undo", title: withShortcut(t("Edit.undo"), "undo"), disabled: !Engine.canUndo(), onclick: actions.undo }),
    iconButton({ icon: "redo", title: withShortcut(t("Edit.redo"), "redo"), disabled: !Engine.canRedo(), onclick: actions.redo }),
  ];
}

function selectedItems(): paper.Item[] {
  return Engine.paperScope?.project?.selectedItems.filter((item) => item.name !== "fabricBoundary" && !item.data?.isHelper) || [];
}

/** The top toolbar: the active tool's options, then a hint about what to do. */
export function renderEditToolbar(actions: EditActions, drawerOpen: boolean = false): HTMLElement {
  const s = Engine.settings;
  const content: HTMLElement[] = [];
  let hint = "";

  if (s.activeTool === "select") {
    const hasSelection = selectedItems().length > 0;
    content.push(
      selectModeControl(s.selectTool ?? "pointer", (mode) => {
        s.selectTool = mode;
        Engine.saveSettings();
        actions.refresh();
      }, "items"),
      ...historyButtons(actions),
      iconButton({
        icon: "delete",
        title: withShortcut(t("Edit.deleteSelected"), "delete"),
        label: t("Edit.delete"),
        danger: true,
        disabled: !hasSelection,
        onclick: () => {
          Engine.deleteSelected();
          actions.refresh();
          actions.refreshCanvas();
        },
      }),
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
    const canDelete = selectedNodes.length > 0 && (Engine.selectedPathForHandles?.segments.length || 0) > 2;
    content.push(
      selectModeControl(s.nodeSelectTool ?? "pointer", (mode) => {
        s.nodeSelectTool = mode;
        Engine.saveSettings();
        actions.refresh();
      }, "nodes"),
      ...historyButtons(actions),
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
      iconButton({
        icon: "delete",
        title: withShortcut(t("Edit.deletePoints"), "delete"),
        label: t("Edit.delete"),
        danger: true,
        disabled: !canDelete,
        onclick: () => {
          Engine.deleteSelectedNodes();
          actions.refresh();
          actions.refreshCanvas();
        },
      }),
    );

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
    hint = renderGuidelineControls(actions, content);
  } else if (currentPatternTool()) {
    hint = renderPatternControls(actions, content);
  } else if (s.activeTool === "layout") {
    hint = renderLayoutControls(actions, content);
  } else if (s.activeTool === "alter" && AlterEngine.alterState.mode !== "none") {
    hint = renderAlterControls(actions, content);
  }

  if (hint) content.push(el("span", { class: "drafting-hint" }, [hint]));

  const scroll = el("div", { class: "toolbar-menu-content" }, content);
  createScrollFade(scroll, "x");
  attachScrollPersistence(scroll, `edit-toolbar-${s.activeTool}`, "x");

  const drawerToggle = iconButton({
    icon: "view_sidebar",
    title: drawerOpen ? t("Edit.hidePieces") : t("Edit.showPieces"),
    label: t("Edit.pieces"),
    active: drawerOpen,
    className: "btn-edit-drawer",
    onclick: actions.toggleDrawer,
  });

  return el("div", { class: "app-toolbar edit-toolbar" }, [
    el("div", { class: "toolbar-section edit-toolbar-tools" }, [scroll]),
    ...(drawerOpen ? [] : [el("div", { class: "toolbar-section edit-toolbar-side" }, [drawerToggle])]),
  ]);
}

// ---- Draw: rectangle, pen and text, as in the project view's drafting toolbar ----

const PX_PER: Record<"in" | "cm", number> = { in: 96, cm: 96 / 2.54 };
const round2 = (n: number) => Math.round(n * 100) / 100;

function textButton(opts: { icon?: string; text: string; title?: string; primary?: boolean; disabled?: boolean; className?: string; onclick: () => void }) {
  return el("button", {
    class: `${opts.primary ? "btn-primary" : "btn-ghost"} ${opts.className ?? ""}`.trim(),
    title: opts.title ?? opts.text,
    disabled: !!opts.disabled,
    onclick: () => {
      if (!opts.disabled) opts.onclick();
    },
  }, [...(opts.icon ? [el("span", { class: "material-symbols-rounded" }, [opts.icon])] : []), opts.text]);
}

/** Rectangle | Pen | Text, then the tool's options; returns the hint. */
function renderDrawControls(actions: EditActions, content: HTMLElement[]): string {
  const s = Engine.settings;
  const tool = s.activeTool as DrawTool;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };

  content.push(renderSegmentedControl<DrawTool>({
    options: [
      { value: "rectangle", icon: "crop_square", label: t("Core.rectangle") || "Rectangle", title: withShortcut(t("Core.rectangle") || "Rectangle", "rectangle") },
      { value: "trace", icon: "ink_pen", label: t("Edit.pen"), title: withShortcut(t("Edit.pen"), "line") },
      { value: "text", icon: "title", label: t("Core.text") || "Text", title: withShortcut(t("Core.text") || "Text", "text") },
    ],
    value: tool,
    onChange: (next) => actions.setTool(next),
    // Pressing the tool that's on turns drawing off, as in the project view.
    onReselect: () => actions.setTool("select"),
    ariaLabel: t("Edit.drawTool"),
    className: "drafting-tabs",
  }));

  const deleteButton = (onclick: () => void) =>
    iconButton({ icon: "delete", title: withShortcut(t("Edit.delete"), "delete"), label: t("Edit.delete"), danger: true, onclick });
  const duplicateButton = () =>
    iconButton({
      icon: "content_copy",
      title: withShortcut(t("Edit.duplicate"), "duplicate"),
      label: t("Edit.duplicate"),
      onclick: () => {
        Engine.duplicateSelection();
        redraw();
      },
    });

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
      return el("div", { class: "control-group" }, [el("label", {}, [which === "w" ? t("Header.width") || "W:" : t("Header.height") || "H:"]), stepper]);
    };
    content.push(side("w"), side("h"));
    if (rect) {
      content.push(duplicateButton(), deleteButton(() => {
        Engine.deleteSelectedRectangle();
        redraw();
      }));
      return t("Edit.hintRectSelected");
    }
    content.push(textButton({
      text: t("Core.add") || "Add",
      primary: true,
      className: "edit-add-rectangle",
      onclick: () => {
        Engine.createRectangle(w, h, unit, Engine.paperScope?.view.center);
        Engine.updateLayoutSelectionBoxes();
        redraw();
      },
    }));
    return t("Edit.hintRect");
  }

  if (tool === "trace") {
    const path = Engine.activeTracePath;
    const count = path?.segments.length ?? 0;
    // Line ends: plain, an arrow, or both (for directions and grain, on the pattern).
    content.push(renderSegmentedControl<"none" | "end" | "both">({
      options: [
        { value: "none", icon: "horizontal_rule", label: t("Edit.endsPlain"), text: t("Edit.endsPlainShort") },
        { value: "end", icon: "arrow_forward", label: t("Edit.endsArrow"), text: t("Edit.endsArrowShort") },
        { value: "both", icon: "swap_horiz", label: t("Edit.endsBoth"), text: t("Edit.endsBothShort") },
      ],
      value: s.traceArrowMode ?? "none",
      onChange: (mode) => {
        Engine.setTraceIsGrainline(false);
        Engine.setTraceArrowMode(mode);
        actions.refresh();
      },
      ariaLabel: t("Edit.lineEnds"),
      className: "edit-line-ends",
    }));
    if (count === 0) return t("Edit.hintPen");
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
          Engine.finishActiveTrace();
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
          Engine.finishActiveTrace();
          redraw();
        },
      }),
    );
    return count < 3 ? t("Edit.hintPenDrawing") : t("Edit.hintPenClose");
  }

  // Text: what to write (and, picked, what it says), its size, a quarter turn.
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
  const size = renderStepper(selected ? Number(selected.fontSize) || s.textFontSize : s.textFontSize, 6, 200, (val) => {
    s.textFontSize = val;
    const item = Engine.getSelectedTextItem();
    if (item) {
      Engine.pushHistory(t("Edit.historyText"));
      item.fontSize = val;
      actions.refreshCanvas();
    }
    Engine.saveSettings();
  }, 2, false, undefined, { prefix: "Size" });
  size.querySelector("input")?.setAttribute("aria-label", t("Edit.textSize"));
  content.push(
    input,
    el("div", { class: "control-group" }, [el("label", {}, [t("Edit.textSizeLabel")]), size]),
    iconButton({
      icon: "rotate_90_degrees_cw",
      title: t("Edit.rotateText"),
      label: t("Edit.rotateTextLabel"),
      onclick: () => {
        const item = Engine.getSelectedTextItem();
        Engine.pushHistory(t("Edit.historyText"));
        s.textRotation = ((s.textRotation || 0) + 90) % 360;
        if (item) item.rotate(90, item.bounds.center);
        Engine.saveSettings();
        redraw();
      },
    }),
  );
  if (selected) {
    content.push(duplicateButton(), deleteButton(() => {
      Engine.deleteSelected();
      redraw();
    }));
    return t("Edit.hintTextSelected");
  }
  return t("Edit.hintText");
}

// ---- Guideline: draw lines to measure with; the picked one's length and angle ----

function renderGuidelineControls(actions: EditActions, content: HTMLElement[]): string {
  const s = Engine.settings;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const idx = s.selectedGuidelineIndex;
  const gl = idx >= 0 && idx < s.guidelines.length ? s.guidelines[idx] : null;
  const count = el("div", { class: "toolbar-text edit-guideline-count" }, [
    el("span", {}, [String(s.guidelines.length)]),
    el("span", {}, [s.guidelines.length === 1 ? t("Edit.line") : t("Edit.lines")]),
  ]);
  if (!gl) {
    content.push(count);
    return t("Edit.hintGuideline");
  }

  const dx = gl.points[1].x - gl.points[0].x;
  const dy = gl.points[1].y - gl.points[0].y;
  const lengthPx = Math.hypot(dx, dy);
  let angle = (Math.atan2(-dy, dx) * 180) / Math.PI;
  if (angle < 0) angle += 360;
  const unit = gl.unit === "cm" ? "cm" : "in";

  const length = renderStepper(round2(lengthPx / PX_PER[unit]), 0.01, null, (val) => {
    Engine.pushHistory(t("Edit.historyGuideline"));
    Engine.updateSelectedGuidelineDistance(val);
    actions.refreshCanvas();
  }, unit === "cm" ? 0.1 : 0.125, false, undefined, {
    unit,
    onToggleUnit: () => {
      gl.unit = unit === "in" ? "cm" : "in";
      gl.distance = String(round2(lengthPx / PX_PER[gl.unit]));
      Engine.saveSettings();
      redraw();
    },
    prefix: "L",
  });
  length.querySelector("input")?.setAttribute("aria-label", t("Edit.guidelineLength"));
  const angleStepper = renderStepper(Math.round(angle * 10) / 10, null, null, (val) => {
    Engine.pushHistory(t("Edit.historyGuideline"));
    Engine.updateSelectedGuidelineAngle(((val % 360) + 360) % 360);
    actions.refreshCanvas();
  }, 1, false, (v) => `${v}°`, { prefix: "∠" });
  angleStepper.querySelector("input")?.setAttribute("aria-label", t("Edit.guidelineAngle"));

  content.push(
    el("div", { class: "control-group" }, [el("label", {}, [t("Edit.length")]), length]),
    el("div", { class: "control-group" }, [el("label", {}, [t("Edit.angle")]), angleStepper]),
    iconButton({
      icon: "swap_horiz",
      title: t("Edit.flipArrow"),
      label: t("Edit.flipArrowLabel"),
      onclick: () => {
        Engine.pushHistory(t("Edit.historyGuideline"));
        Engine.flipSelectedGuidelineArrow();
        Engine.updateGuidelinesOverlay();
        redraw();
      },
    }),
    iconButton({
      icon: "delete",
      title: withShortcut(t("Edit.deleteGuideline"), "delete"),
      label: t("Edit.delete"),
      danger: true,
      onclick: () => {
        Engine.deleteSelectedGuideline();
        redraw();
      },
    }),
    count,
  );
  return t("Edit.hintGuidelineSelected");
}

// ---- Pattern: notches, seam allowance, grainline, symbols, copies ----

/** The symbols to place: a buttonhole (drawn), then icons. */
const SYMBOLS: { value: string; icon?: string; labelKey: string }[] = [
  { value: "svg-buttonhole", labelKey: "Edit.symbolButtonhole" },
  { value: "close", icon: "close", labelKey: "Edit.symbolCross" },
  { value: "add", icon: "add", labelKey: "Edit.symbolPlus" },
  { value: "radio_button_unchecked", icon: "radio_button_unchecked", labelKey: "Edit.symbolCircle" },
  { value: "add_circle", icon: "add_circle", labelKey: "Edit.symbolCirclePlus" },
  { value: "star", icon: "star", labelKey: "Edit.symbolStar" },
];

function buttonholeIcon() {
  return el("svg", { viewBox: "-12 -12 24 24", class: "edit-buttonhole-icon", "aria-hidden": "true" }, [
    el("line", { x1: "0", y1: "-10", x2: "0", y2: "10" }),
    el("line", { x1: "-5", y1: "-10", x2: "5", y2: "-10" }),
    el("line", { x1: "-5", y1: "10", x2: "5", y2: "10" }),
  ]);
}

function renderPatternControls(actions: EditActions, content: HTMLElement[]): string {
  const s = Engine.settings;
  const tool = currentPatternTool()!;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };

  content.push(renderSegmentedControl<PatternTool>({
    options: [
      { value: "notch", icon: "content_cut", label: t("Edit.notch") },
      { value: "seam_allowance", icon: "select_all", label: t("Edit.seamAllowance"), text: t("Edit.seamShort") },
      { value: "grainline", icon: "straighten", label: t("Core.grainline") || "Grainline", text: t("Edit.grainShort") },
      { value: "stamp", icon: "approval", label: t("Edit.symbols"), text: t("Edit.symbolsShort") },
      { value: "duplicate", icon: "control_point_duplicate", label: t("Edit.copies"), text: t("Edit.copiesShort") },
    ],
    value: tool,
    onChange: (next) => actions.setPatternTool(next),
    onReselect: () => actions.setTool("select"),
    ariaLabel: t("Edit.patternTools"),
    className: "drafting-tabs edit-pattern-tabs",
  }));

  if (tool === "notch") {
    const count = renderStepper(s.notchType || 1, 1, 5, (val) => {
      s.notchType = Math.max(1, Math.min(5, Math.round(val)));
      Engine.saveSettings();
    }, 1, false, (v) => String(Math.round(v)), { prefix: "#" });
    count.querySelector("input")?.setAttribute("aria-label", t("Edit.notchCount"));
    content.push(el("div", { class: "control-group" }, [el("label", {}, [t("Edit.notchCountLabel")]), count]));
    return t("Edit.hintNotch");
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
    if (path) {
      content.push(iconButton({
        icon: "delete",
        title: t("Edit.deleteSeam"),
        label: t("Edit.delete"),
        danger: true,
        onclick: () => {
          Engine.deleteActiveSeamAllowance();
          redraw();
        },
      }));
      return side >= 0 ? t("Edit.hintSeamSide") : t("Edit.hintSeamSelected");
    }
    return t("Edit.hintSeam");
  }

  if (tool === "grainline") {
    const gl = Engine.activeGrainlineItem && Engine.activeGrainlineItem.project ? Engine.activeGrainlineItem : null;
    const info = gl ? Engine.getSelectedGrainlineInfo() : null;
    if (!gl || !info) return Engine.activeTracePath ? t("Edit.hintGrainEnd") : t("Edit.hintGrain");
    const unit = info.unit === "cm" ? "cm" : "in";
    const length = renderStepper(info.length, 0.1, null, (val) => {
      Engine.updateSelectedGrainlineLength(val);
      actions.refreshCanvas();
    }, unit === "cm" ? 0.5 : 0.25, false, (v) => `${v} ${unit}`, { prefix: "L" });
    length.querySelector("input")?.setAttribute("aria-label", t("Edit.grainLength"));
    const angle = renderStepper(info.angle, null, null, (val) => {
      Engine.updateSelectedGrainlineAngle(((val % 360) + 360) % 360);
      actions.refreshCanvas();
    }, 1, false, (v) => `${v}°`, { prefix: "∠" });
    angle.querySelector("input")?.setAttribute("aria-label", t("Edit.grainAngle"));
    const arrows = (gl.data?.grainlineArrows as Engine.GrainlineArrowMode) || "both";
    const label = el("input", {
      type: "text",
      class: "toolbar-text-input technical-input edit-grain-label",
      value: gl.data?.grainlineLabel ?? (t("Core.grainline") || "GRAINLINE"),
      "aria-label": t("Edit.grainLabel"),
      autocomplete: "off",
    }) as HTMLInputElement;
    label.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" || e.key === "Escape") label.blur();
    });
    label.addEventListener("change", () => {
      Engine.pushHistory(t("Edit.historyGrain"));
      Engine.updateSelectedGrainlineLabel(label.value);
      redraw();
    });
    content.push(
      el("div", { class: "control-group" }, [el("label", {}, [t("Edit.length")]), length]),
      el("div", { class: "control-group" }, [el("label", {}, [t("Edit.angle")]), angle]),
      renderSegmentedControl<"both" | "end" | "none">({
        options: [
          { value: "both", icon: "swap_horiz", label: t("Edit.endsBoth"), text: t("Edit.endsBothShort") },
          { value: "end", icon: "arrow_forward", label: t("Edit.endsArrow"), text: t("Edit.endsArrowShort") },
          { value: "none", icon: "horizontal_rule", label: t("Edit.endsPlain"), text: t("Edit.endsPlainShort") },
        ],
        value: arrows === "start" ? "end" : arrows,
        onChange: (mode) => {
          Engine.updateSelectedGrainlineArrows(mode);
          redraw();
        },
        ariaLabel: t("Edit.lineEnds"),
        className: "edit-line-ends",
      }),
      label,
      textButton({
        icon: "straighten",
        text: t("Edit.alignToGrain"),
        title: t("Edit.alignToGrainTitle"),
        onclick: () => {
          Engine.pushHistory(t("Edit.historyGrain"));
          Engine.alignGroupToGrainline();
          redraw();
        },
      }),
      iconButton({
        icon: "delete",
        title: t("Edit.deleteGrain"),
        label: t("Edit.delete"),
        danger: true,
        onclick: () => {
          Engine.pushHistory(t("Edit.historyGrain"));
          gl.remove();
          Engine.setActiveGrainlineItem(null);
          Engine.saveSettings();
          redraw();
        },
      }),
    );
    return t("Edit.hintGrainSelected");
  }

  if (tool === "stamp") {
    const current = s.currentStampIcon || "svg-buttonhole";
    const fileInput = el("input", { type: "file", accept: ".svg,image/svg+xml", style: "display: none" }) as HTMLInputElement;
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file) return;
      s.currentStampIcon = "svg-custom";
      s.importedSvgData = await file.text();
      Engine.saveSettings();
      actions.refresh();
    };
    const symbols = renderSegmentedControl<string>({
      options: [
        ...SYMBOLS.map((sym) => ({ value: sym.value, icon: sym.icon ?? "horizontal_rule", label: t(sym.labelKey) })),
        { value: "svg-custom", icon: "upload_file", label: t("Edit.symbolFromSvg") },
      ],
      value: current,
      onChange: (value) => {
        if (value === "svg-custom" && !s.importedSvgData) {
          fileInput.click();
          return;
        }
        s.currentStampIcon = value;
        Engine.saveSettings();
        actions.refresh();
      },
      // Your own symbol again: pick another SVG.
      onReselect: (value) => {
        if (value === "svg-custom") fileInput.click();
      },
      ariaLabel: t("Edit.symbols"),
      className: "edit-symbols",
    });
    // The buttonhole is drawn, not an icon.
    const holeIcon = symbols.querySelector('[data-value="svg-buttonhole"] .segmented-icon');
    if (holeIcon) {
      const svg = buttonholeIcon();
      svg.setAttribute("class", "segmented-icon edit-buttonhole-icon");
      holeIcon.replaceWith(svg);
    }
    content.push(symbols, fileInput);
    const picked = Engine.getSelectedStampItem();
    if (picked) {
      content.push(
        iconButton({
          icon: "rotate_90_degrees_cw",
          title: t("Edit.rotateSymbol"),
          label: t("Edit.rotateTextLabel"),
          onclick: () => {
            Engine.pushHistory(t("Edit.historySymbol"));
            Engine.rotateSelectedStamp(90);
            Engine.saveSettings();
            redraw();
          },
        }),
        iconButton({
          icon: "delete",
          title: withShortcut(t("Edit.delete"), "delete"),
          label: t("Edit.delete"),
          danger: true,
          onclick: () => {
            Engine.pushHistory(t("Edit.historySymbol"));
            Engine.getSelectedStampItem()?.remove();
            Engine.setActiveStampItem(null);
            Engine.clearLayoutSelectionBoxes();
            Engine.saveSettings();
            redraw();
          },
        }),
      );
      return t("Edit.hintSymbolSelected");
    }
    return t("Edit.hintSymbol");
  }

  // Copies: a plain copy, a mirrored one that follows the original, or unfolding along a fold.
  const mode = s.duplicateMode === "linked_mirror" ? "linked_mirror" : s.duplicateMode === "unfold" || s.duplicateMode === "mirror_line" ? "unfold" : "duplicate";
  content.push(renderSegmentedControl<"duplicate" | "linked_mirror" | "unfold">({
    options: [
      { value: "duplicate", icon: "content_copy", label: t("Edit.copyPlain"), text: t("Edit.copyPlainShort") },
      { value: "linked_mirror", icon: "flip", label: t("Edit.copyMirror"), text: t("Edit.copyMirrorShort") },
      { value: "unfold", icon: "unfold_more", label: t("Edit.copyUnfold"), text: t("Edit.copyUnfoldShort") },
    ],
    value: mode,
    onChange: (next) => {
      s.duplicateMode = next;
      Engine.saveSettings();
      actions.refresh();
    },
    ariaLabel: t("Edit.copies"),
    className: "edit-copy-modes",
  }));
  return mode === "duplicate" ? t("Edit.hintCopy") : mode === "linked_mirror" ? t("Edit.hintMirror") : t("Edit.hintUnfold");
}

// ---- Laying out on fabric (from the drawer's Fabric section) ----

function renderLayoutControls(actions: EditActions, content: HTMLElement[]): string {
  const s = Engine.settings;
  const fab = s.fabricDimensions;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const hasFabric = fab.width > 0 && fab.length > 0;
  content.push(
    iconButton({
      icon: "checklist",
      title: t("Edit.layoutMultiTitle"),
      label: t("Edit.layoutMulti"),
      active: !!s.layoutMultiSelect,
      onclick: () => {
        s.layoutMultiSelect = !s.layoutMultiSelect;
        Engine.saveSettings();
        actions.refresh();
      },
    }),
    iconButton({
      icon: "straighten",
      title: t("Edit.snapToGrainTitle"),
      label: t("Edit.snapToGrain"),
      onclick: () => {
        Engine.pushHistory(t("Edit.historyLayout"));
        Engine.snapSelectedPiecesToGrain();
        redraw();
      },
    }),
    textButton({
      icon: "auto_awesome_mosaic",
      text: t("Edit.autofit"),
      title: t("Edit.autofitTitle"),
      primary: true,
      disabled: !hasFabric,
      className: "edit-autofit",
      onclick: () => {
        Engine.pushHistory(t("Edit.historyLayout"));
        const res = Engine.autofitPieces();
        redraw();
        const ppi = fab.unit === "cm" ? 96 / 2.54 : 96;
        showToast(res.unplacedNames.length > 0
          ? t("Edit.autofitPartial").replace("{n}", String(res.placedCount)).replace("{names}", res.unplacedNames.join(", "))
          : t(res.placedCount === 1 ? "Edit.autofitDoneOne" : "Edit.autofitDone").replace("{n}", String(res.placedCount)).replace("{length}", `${(res.usedLengthPx / ppi).toFixed(1)} ${fab.unit}`));
      },
    }),
    textButton({ text: t("Edit.done"), onclick: () => actions.setTool("select") }),
  );
  return hasFabric ? t("Edit.hintLayout") : t("Edit.hintLayoutNoFabric");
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
      el("span", { class: "material-symbols-rounded" }, [isSlash ? "call_split" : "tune"]),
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
