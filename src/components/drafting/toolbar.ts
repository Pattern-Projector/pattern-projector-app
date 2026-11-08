import { el } from "@/lib/dom";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { state } from "@/state";
import { t } from "@/lib/i18n";
import { renderStepper } from "@/components/stepper";
import type { ProjectSettings } from "@/views/project/engine";
import { withShortcut, type ShortcutId } from "@/lib/shortcuts";
import { renderMirrorNote } from "@/components/mirror-note";
import { renderSegmentedControl } from "@/components/segmented-control";
import { penNibIcon } from "@/components/icons";
import { getActiveMirror } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";

export interface DraftingToolbarActions {
  onSetMode: (mode: "none" | "rectangle" | "line" | "text") => void;
  onAddRectangleAtCenter: (w: string, h: string, unit: "in" | "cm") => void;
  onAddDraftingTextAtCenter: (text: string) => void;
  onEditDraftingText: () => void;
  onDeleteSelected: () => void;
  onDuplicateSelected?: () => void;
  /** The selected rectangle's size, in its unit ("" leaves that side as it is). */
  onUpdateRectangleDimensions?: (w: string, h: string) => void;
  onUpdateRectangleUnit?: (unit: "in" | "cm") => void;
  /** The unit of the selected drafted line's length (edited beside the line). */
  onUpdateDraftingLineUnit?: (unit: "in" | "cm") => void;
  onTurnOffMirror?: () => void;
  /** Pen: finish the line (optionally closing it into a shape), or take back its last point. */
  onPenDone?: (close?: boolean) => void;
  onPenUndo?: () => void;
}

type Unit = "in" | "cm";
const PX_PER_UNIT: Record<Unit, number> = { in: 96, cm: 96 / 2.54 };
const roundSize = (n: number) => Math.round(n * 100) / 100;

/**
 * The size and unit for the next rectangle (Add, or a tap with the rectangle tool), kept between
 * toolbar redraws so they don't reset to 10 × 10 every time the view updates.
 */
const nextRect: { w: number; h: number; unit: Unit | null } = { w: 0, h: 0, unit: null };

/** Until it's changed: 4 in, or 10 cm, square (big enough to see, small enough to fit). */
function initNextRect(unit: Unit) {
  if (nextRect.unit === unit) return;
  if (nextRect.unit !== null) {
    const factor = PX_PER_UNIT[nextRect.unit] / PX_PER_UNIT[unit];
    nextRect.w = roundSize(nextRect.w * factor);
    nextRect.h = roundSize(nextRect.h * factor);
    nextRect.unit = unit;
  } else {
    nextRect.unit = unit;
    nextRect.w = nextRect.h = unit === "cm" ? 10 : 4;
  }
}

/** The size a tap with the rectangle tool (or Add) makes, in its unit. */
export function getNextRectangle(s?: Pick<ProjectSettings, "unit">): { w: number; h: number; unit: Unit } {
  initNextRect(state.unit);
  return { w: nextRect.w, h: nextRect.h, unit: nextRect.unit! };
}

export function renderDraftingToolbar(s: ProjectSettings, actions: DraftingToolbarActions): HTMLElement {
  const container = el("div", { class: "line-settings-toolbar", style: `display: ${s.showDraftingToolbar && !s.isCalibrating ? "flex" : "none"}` });
  // Redrawn on every change: keep where it was scrolled to, so pressing a button doesn't jump it back.
  attachScrollPersistence(container, "drafting-toolbar", "x");

  // Mirrored: anything drawn on the reflected side would be saved against the hidden pattern
  // underneath and land somewhere else once the mirror is off, so drafting waits. Say why, and
  // offer the way out, rather than greying the tool out or switching the mirror off unasked.
  if (getActiveMirror(s)) {
    container.append(renderMirrorNote("Drafting is off while the pattern is mirrored", () => actions.onTurnOffMirror?.()));
    makeFloatingDraggable(container, { id: "project-toolbar", orientation: "horizontal" });
    return container;
  }

  // Rectangle | Pen | Text: icons, with their names when "Show button labels" is on.
  const modes: { id: "rectangle" | "line" | "text"; icon: string | (() => SVGElement); label: string; shortcut: ShortcutId }[] = [
    { id: "rectangle", icon: "crop_square", label: t("Core.rectangle") || "Rectangle", shortcut: "rectangle" },
    { id: "line", icon: penNibIcon, label: "Pen", shortcut: "line" },
    { id: "text", icon: "title", label: t("Core.text") || "Text", shortcut: "text" },
  ];
  // The segment for what's showing: the drawing mode, or else the kind of shape selected.
  const selectedKind =
    s.selectedRectangleIndex >= 0 ? "rectangle" :
    s.selectedDraftingLineIndex >= 0 ? "line" :
    s.selectedDraftingTextIndex >= 0 ? "text" : null;
  const activeMode = s.draftingMode !== "none" ? s.draftingMode : selectedKind;
  container.append(renderSegmentedControl({
    options: modes.map((m) => ({ value: m.id, icon: m.icon, label: m.label, title: withShortcut(m.label, m.shortcut) })),
    value: activeMode,
    // Pressing the tool that's on turns it off.
    onChange: (mode) => actions.onSetMode(mode),
    onReselect: (mode) => actions.onSetMode(s.draftingMode === mode ? "none" : mode),
    ariaLabel: "Drafting tool",
    className: "drafting-tabs",
  }));

  // The tools for what's selected (or the tool that's on), then a hint about what to do on the
  // pattern, after all of them.
  let hint: string | null = null;

  const iconBtn = (icon: string, title: string, onclick: () => void, label?: string) =>
    el("button", { class: "btn-ghost", title, ...(label ? { "data-label": label } : {}), onclick }, [
      el("span", { class: "material-symbols-rounded" }, [icon]),
    ]);
  const delBtn = () => iconBtn("delete", withShortcut(t("Core.delete") || "Delete", "delete"), () => actions.onDeleteSelected());
  const dupBtn = () => iconBtn("content_copy", withShortcut("Duplicate", "duplicate"), () => actions.onDuplicateSelected?.());

  const rect = s.selectedRectangleIndex >= 0 ? s.rectangles[s.selectedRectangleIndex] : undefined;
  // While the pen is drawing, its line counts as selected; the pen's controls come first.
  const penDrawing = s.draftingMode === "line" && s.penLineIndex >= 0;
  const selectedLine = !penDrawing && s.selectedDraftingLineIndex >= 0 ? s.draftingLines[s.selectedDraftingLineIndex] : undefined;
  if (rect) {
    container.append(...renderRectangleControls(s, actions, rect), dupBtn(), delBtn());
    if (s.draftingMode === "rectangle") {
      // The next one tapped in is the size showing: this one's (like Inkscape's last-used size).
      nextRect.unit = rect.unit;
      nextRect.w = roundSize(rect.w / PX_PER_UNIT[rect.unit]);
      nextRect.h = roundSize(rect.h / PX_PER_UNIT[rect.unit]);
      hint = "Drag to draw another, or tap to place one this size.";
    }
  } else if (selectedLine) {
    // Its length and unit are edited beside the line (src/components/measure-inputs).
    container.append(
      dupBtn(),
      delBtn(),
    );
    hint = "Pull a side to curve it. Double-tap a side to straighten it.";
  } else if (s.selectedDraftingTextIndex >= 0) {
    // Turn and resize with the handles on the text; type by double-tapping it or with Edit.
    container.append(iconBtn("edit", "Edit text (double-tap the text)", () => actions.onEditDraftingText(), "Edit"), dupBtn(), delBtn());
  } else if (s.draftingMode === "line") {
    // Pen: tap to add points; the toolbar finishes the line (or closes it into a shape).
    const pen = s.penLineIndex >= 0 ? s.draftingLines[s.penLineIndex] : undefined;
    const count = pen?.nodes.length ?? 0;
    if (count === 0) {
      hint = "Tap to drop points. Curve the sides after.";
    } else {
      container.append(
        iconBtn("undo", "Undo point", () => actions.onPenUndo?.(), "Undo point"),
        el("button", {
          class: `btn-ghost ${count < 3 ? "disabled" : ""}`,
          disabled: count < 3,
          title: count < 3 ? "Close shape (needs 3 points)" : "Close shape (or tap the first point)",
          "data-label": "Close",
          onclick: () => actions.onPenDone?.(true),
        }, [el("span", { class: "material-symbols-rounded" }, ["crop_square"])]),
        el("button", { class: "btn-primary", onclick: () => actions.onPenDone?.(false) }, ["Done"]),
      );
      hint = count < 3 ? "Tap to drop points." : "Tap to drop points, or tap the first one to close.";
    }
  } else if (s.draftingMode === "text") {
    const input = el("input", {
      type: "text",
      class: "toolbar-text-input technical-input drafting-text-input",
      placeholder: "Type text, or tap the pattern",
      "aria-label": "Text to add",
    }) as HTMLInputElement;
    const add = () => {
      if (!input.value.trim()) return;
      actions.onAddDraftingTextAtCenter(input.value);
    };
    input.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        add();
      }
    });
    container.append(
      input,
      el("button", { class: "btn-primary", onclick: add }, [t("Core.add") || "Add"])
    );
  } else if (s.draftingMode === "rectangle") {
    // Nothing selected: the size for the next rectangle, and Add to put one in the middle.
    const addBtn = el("button", {
      class: "btn-primary",
      onclick: () => {
        const next = getNextRectangle(s);
        actions.onAddRectangleAtCenter(String(next.w), String(next.h), next.unit);
      },
    }, [t("Core.add") || "Add"]);
    container.append(...renderRectangleControls(s, actions), addBtn);
    hint = "Drag to draw, or tap to place one this size.";
  }

  if (hint) container.append(el("span", { class: "drafting-hint" }, [hint]));
  makeFloatingDraggable(container, { id: "project-toolbar", orientation: "horizontal" });
  return container;
}

/**
 * Width and height steppers for the selected rectangle, or (with none selected) for the next one added.
 */
function renderRectangleControls(
  s: ProjectSettings,
  actions: DraftingToolbarActions,
  rect?: ProjectSettings["rectangles"][number],
): HTMLElement[] {
  initNextRect(state.unit);
  const unit: Unit = rect ? rect.unit : nextRect.unit!;
  const step = unit === "cm" ? 0.5 : 0.25;
  const w = rect ? roundSize(rect.w / PX_PER_UNIT[unit]) : nextRect.w;
  const h = rect ? roundSize(rect.h / PX_PER_UNIT[unit]) : nextRect.h;

  const toggleUnit = () => {
    const nextUnit: Unit = unit === "cm" ? "in" : "cm";
    state.unit = nextUnit;
    initNextRect(nextUnit);
    if (rect) {
      actions.onUpdateRectangleUnit?.(nextUnit);
    } else {
      actions.onSetMode(s.draftingMode);
    }
  };

  const wStepper = renderStepper(w, 0.1, null, (val) => {
    if (rect) actions.onUpdateRectangleDimensions?.(String(val), "");
    else nextRect.w = val;
  }, step, false, undefined, { unit, onToggleUnit: toggleUnit, prefix: "W" });
  const hStepper = renderStepper(h, 0.1, null, (val) => {
    if (rect) actions.onUpdateRectangleDimensions?.("", String(val));
    else nextRect.h = val;
  }, step, false, undefined, { unit, onToggleUnit: toggleUnit, prefix: "H" });
  wStepper.querySelector("input")?.setAttribute("aria-label", "Rectangle width");
  hStepper.querySelector("input")?.setAttribute("aria-label", "Rectangle height");

  return [
    el("div", { class: "control-group" }, [el("label", {}, [t("Header.width") || "W:"]), wStepper]),
    el("div", { class: "control-group" }, [el("label", {}, [t("Header.height") || "H:"]), hStepper]),
  ];
}
