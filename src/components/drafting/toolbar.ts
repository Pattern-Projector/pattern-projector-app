import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderStepper } from "@/components/stepper";
import { renderUnitToggle, IN_CM } from "@/components/unit-toggle";
import type { ProjectSettings } from "@/views/project/engine";
import { withShortcut, type ShortcutId } from "@/lib/shortcuts";
import { renderMirrorNote } from "@/components/mirror-note";
import { getActiveMirror } from "@/views/project/engine";

export interface DraftingToolbarActions {
  onSetMode: (mode: "none" | "rectangle" | "line" | "text") => void;
  onAddRectangleAtCenter: (w: string, h: string, unit: "in" | "cm") => void;
  onAddDraftingTextAtCenter: (text: string) => void;
  onEditDraftingText: () => void;
  onDeleteSelected: () => void;
  /** The selected rectangle's size, in its unit ("" leaves that side as it is). */
  onUpdateRectangleDimensions?: (w: string, h: string) => void;
  onUpdateRectangleUnit?: (unit: "in" | "cm") => void;
  onTurnOffMirror?: () => void;
  /** Pen: finish the line (optionally closing it into a shape), or take back its last point. */
  onPenDone?: (close?: boolean) => void;
  onPenUndo?: () => void;
}

type Unit = "in" | "cm";
const PX_PER_UNIT: Record<Unit, number> = { in: 96, cm: 96 / 2.54 };
const roundSize = (n: number) => Math.round(n * 100) / 100;

/**
 * The size and unit for the next rectangle (Add), kept between toolbar redraws so they don't
 * reset to 10 × 10 every time the view updates.
 */
const nextRect: { w: number; h: number; unit: Unit | null } = { w: 10, h: 10, unit: null };

export function renderDraftingToolbar(s: ProjectSettings, actions: DraftingToolbarActions): HTMLElement {
  const container = el("div", { class: "line-settings-toolbar", style: `display: ${s.showDraftingToolbar && !s.isCalibrating ? "flex" : "none"}` });

  // Mirrored: anything drawn on the reflected side would be saved against the hidden pattern
  // underneath and land somewhere else once the mirror is off, so drafting waits. Say why, and
  // offer the way out, rather than greying the tool out or switching the mirror off unasked.
  if (getActiveMirror(s)) {
    container.append(renderMirrorNote("Drafting is off while the pattern is mirrored", () => actions.onTurnOffMirror?.()));
    return container;
  }

  // Rectangle | Pen | Text, styled like the show/hide control: icons, with their names when
  // "Show button labels" is on (see .appearance-tabs in views/import/toolbar.css).
  const modes: { id: "rectangle" | "line" | "text"; icon: string; label: string; shortcut: ShortcutId }[] = [
    { id: "rectangle", icon: "crop_square", label: t("Core.rectangle") || "Rectangle", shortcut: "rectangle" },
    { id: "line", icon: "polyline", label: "Pen", shortcut: "line" },
    { id: "text", icon: "title", label: t("Core.text") || "Text", shortcut: "text" },
  ];
  // The segment for what's showing: the drawing mode, or else the kind of shape selected.
  const selectedKind =
    s.selectedRectangleIndex >= 0 ? "rectangle" :
    s.selectedDraftingLineIndex >= 0 ? "line" :
    s.selectedDraftingTextIndex >= 0 ? "text" : null;
  const activeMode = s.draftingMode !== "none" ? s.draftingMode : selectedKind;
  container.append(el(
    "div",
    { class: "mode-toggle-pill appearance-tabs drafting-tabs", role: "group", "aria-label": "Drafting tool" },
    modes.map((m) => el("button", {
      class: `layer-chip ${activeMode === m.id ? "active" : ""}`,
      title: withShortcut(m.label, m.shortcut),
      "aria-label": m.label,
      "aria-pressed": String(activeMode === m.id),
      onclick: () => actions.onSetMode(s.draftingMode === m.id ? "none" : m.id),
    }, [
      el("span", { class: "material-symbols-rounded", style: "font-size: 16px;" }, [m.icon]),
      el("span", { class: "appearance-tab-label" }, [m.label]),
    ]))
  ));

  // A drafted line's length is edited beside the line itself (src/components/measure-inputs), so
  // for a line the toolbar only offers Delete. A rectangle's size is in both places.
  const delBtn = () => el("button", {
    class: "btn-ghost",
    title: withShortcut(t("Core.delete") || "Delete", "delete"),
    onclick: () => actions.onDeleteSelected()
  }, [el("span", { class: "material-symbols-rounded" }, ["delete"])]);

  const rect = s.selectedRectangleIndex >= 0 ? s.rectangles[s.selectedRectangleIndex] : undefined;
  // While the pen is drawing, its line counts as selected; the pen's controls come first.
  const penDrawing = s.draftingMode === "line" && s.penLineIndex >= 0;
  if (rect) {
    container.append(...renderRectangleControls(s, actions, rect), delBtn());
  } else if (s.selectedDraftingLineIndex >= 0 && !penDrawing) {
    container.append(
      el("span", { class: "drafting-hint" }, ["Pull a side to curve it. Double-tap a side to straighten it."]),
      delBtn(),
    );
  } else if (s.selectedDraftingTextIndex >= 0) {
    // Turn and resize with the handles on the text; type by double-tapping it or with Edit.
    container.append(
      el("button", {
        class: "btn-ghost",
        title: "Edit text (double-tap the text)",
        "data-label": "Edit",
        onclick: () => actions.onEditDraftingText(),
      }, [el("span", { class: "material-symbols-rounded" }, ["edit"])]),
      delBtn()
    );
  } else if (s.draftingMode === "line") {
    // Pen: tap to add points; the toolbar finishes the line (or closes it into a shape).
    const pen = s.penLineIndex >= 0 ? s.draftingLines[s.penLineIndex] : undefined;
    const count = pen?.nodes.length ?? 0;
    if (count === 0) {
      container.append(el("span", { class: "drafting-hint" }, ["Tap to drop points. Curve the sides after."]));
    } else {
      container.append(
        el("button", {
          class: "btn-ghost",
          title: "Undo point",
          "data-label": "Undo point",
          onclick: () => actions.onPenUndo?.(),
        }, [el("span", { class: "material-symbols-rounded" }, ["undo"])]),
        el("button", {
          class: `btn-ghost ${count < 3 ? "disabled" : ""}`,
          disabled: count < 3,
          title: count < 3 ? "Close shape (needs 3 points)" : "Close shape (or tap the first point)",
          "data-label": "Close",
          onclick: () => actions.onPenDone?.(true),
        }, [el("span", { class: "material-symbols-rounded" }, ["crop_square"])]),
        el("button", { class: "btn-primary", onclick: () => actions.onPenDone?.(false) }, ["Done"]),
      );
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
      onclick: () => actions.onAddRectangleAtCenter(String(nextRect.w), String(nextRect.h), nextRect.unit ?? s.unit),
    }, [t("Core.add") || "Add"]);
    container.append(...renderRectangleControls(s, actions), addBtn);
  }

  return container;
}

/**
 * Width and height steppers and the in/cm control, like the calibration tool: for the selected
 * rectangle, or (with none selected) for the next one added.
 */
function renderRectangleControls(
  s: ProjectSettings,
  actions: DraftingToolbarActions,
  rect?: ProjectSettings["rectangles"][number],
): HTMLElement[] {
  if (!nextRect.unit) nextRect.unit = s.unit;
  const unit: Unit = rect ? rect.unit : nextRect.unit;
  const step = unit === "cm" ? 0.5 : 0.25;
  const w = rect ? roundSize(rect.w / PX_PER_UNIT[unit]) : nextRect.w;
  const h = rect ? roundSize(rect.h / PX_PER_UNIT[unit]) : nextRect.h;

  const wStepper = renderStepper(w, 0.1, null, (val) => {
    if (rect) actions.onUpdateRectangleDimensions?.(String(val), "");
    else nextRect.w = val;
  }, step);
  const hStepper = renderStepper(h, 0.1, null, (val) => {
    if (rect) actions.onUpdateRectangleDimensions?.("", String(val));
    else nextRect.h = val;
  }, step);
  wStepper.querySelector("input")?.setAttribute("aria-label", "Rectangle width");
  hStepper.querySelector("input")?.setAttribute("aria-label", "Rectangle height");

  const unitToggle = renderUnitToggle({
    value: unit,
    units: IN_CM,
    onChange: (next) => {
      if (rect) {
        // Same size, shown in the other unit (the toolbar redraws with it).
        actions.onUpdateRectangleUnit?.(next);
        return;
      }
      // The next rectangle keeps its size in the other unit.
      const factor = PX_PER_UNIT[nextRect.unit!] / PX_PER_UNIT[next];
      nextRect.w = roundSize(nextRect.w * factor);
      nextRect.h = roundSize(nextRect.h * factor);
      nextRect.unit = next;
      const setValue = (stepper: HTMLElement, val: number) => {
        const input = stepper.querySelector("input");
        if (input) input.value = String(val);
      };
      setValue(wStepper, nextRect.w);
      setValue(hStepper, nextRect.h);
    },
  });

  return [
    el("div", { class: "control-group" }, [el("label", {}, [t("Header.width") || "W:"]), wStepper]),
    el("div", { class: "control-group" }, [el("label", {}, [t("Header.height") || "H:"]), hStepper]),
    unitToggle,
  ];
}
