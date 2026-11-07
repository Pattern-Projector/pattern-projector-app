/**
 * The edit view's rail and top toolbar, in the project view's style: the tools on the rail
 * (filled while on), the tool's options along the top, the unique-to-edit panel in a drawer from
 * the right (src/views/edit/drawer.ts).
 */
import { state } from "@/state";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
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
export const isDrawTool = (tool: Tool): tool is DrawTool => (DRAW_TOOLS as Tool[]).includes(tool);

export interface EditActions {
  setTool: (tool: Tool) => void;
  /** Draw on the rail: the last drawing tool used, or off again. */
  toggleDraw: () => void;
  undo: () => void;
  redo: () => void;
  flipH: () => void;
  flipV: () => void;
  rotate: () => void;
  fit: () => void;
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

/** The rail: turn and flip, the tools, the pieces drawer, then Save and Project. */
export function renderEditRail(actions: EditActions, drawerOpen: boolean) {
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
    railButton({ icon: "fit_screen", title: withShortcut(t("Edit.fit"), "fit"), label: t("Edit.fitLabel"), onclick: actions.fit }),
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
  ]);

  const panel = el("div", { class: "toolbar-group" }, [
    railButton({
      icon: "layers",
      title: drawerOpen ? t("Edit.hidePieces") : t("Edit.showPieces"),
      label: t("Edit.pieces"),
      active: drawerOpen,
      className: "btn-edit-drawer",
      onclick: actions.toggleDrawer,
    }),
  ]);

  const saveActions = el("div", { class: "toolbar-group" }, [
    railButton({ icon: "save", title: withShortcut(t("Edit.save"), "save"), label: t("Edit.saveLabel"), className: "btn-edit-save", onclick: actions.save }),
    railButton({ icon: "videocam", title: t("Edit.project"), label: t("Edit.projectLabel"), className: "btn-edit-project", onclick: actions.project }),
  ]);

  state.headerToolbar = el("div", { class: "rail-toolbar edit-rail" }, [quickActions, tools, panel, saveActions]);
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

function iconButton(opts: { icon: string; title: string; label?: string; disabled?: boolean; active?: boolean; danger?: boolean; onclick: () => void }) {
  return el("button", {
    class: `btn-ghost icon-only ${opts.danger ? "danger" : ""} ${opts.active ? "active" : ""}`.trim(),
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
export function renderEditToolbar(actions: EditActions): HTMLElement {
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
            { unit, onToggleUnit: toggleUnit },
          ),
        ]);
      content.push(position("x"), position("y"));
    }
    hint = !hasPath ? t("Edit.hintNode") : s.isAddingPoint ? t("Edit.hintAddPoint") : t("Edit.hintNodeSelected");
  } else if (isDrawTool(s.activeTool)) {
    hint = renderDrawControls(actions, content);
  } else if (s.activeTool === "guideline") {
    hint = renderGuidelineControls(actions, content);
  }

  if (hint) content.push(el("span", { class: "drafting-hint" }, [hint]));

  const scroll = el("div", { class: "toolbar-menu-content" }, content);
  createScrollFade(scroll, "x");
  attachScrollPersistence(scroll, `edit-toolbar-${s.activeTool}`, "x");
  return el("div", { class: "app-toolbar edit-toolbar" }, [el("div", { class: "toolbar-section" }, [scroll])]);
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
      }, step, false, undefined, { unit, onToggleUnit: toggleUnit });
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
  }, 2);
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
  });
  length.querySelector("input")?.setAttribute("aria-label", t("Edit.guidelineLength"));
  const angleStepper = renderStepper(Math.round(angle * 10) / 10, null, null, (val) => {
    Engine.pushHistory(t("Edit.historyGuideline"));
    Engine.updateSelectedGuidelineAngle(((val % 360) + 360) % 360);
    actions.refreshCanvas();
  }, 1, false, (v) => `${v}°`);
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
