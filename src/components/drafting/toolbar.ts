import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderStepper } from "@/components/stepper";
import { renderUnitToggle, IN_CM } from "@/components/unit-toggle";
import type { ProjectSettings } from "@/views/project/engine";
import { withShortcut, type ShortcutId } from "@/lib/shortcuts";

export interface DraftingToolbarActions {
  onSetMode: (mode: "none" | "rectangle" | "line" | "text") => void;
  onAddRectangleAtCenter: (w: string, h: string, unit: "in" | "cm") => void;
  onAddDraftingTextAtCenter: (text: string) => void;
  onEditDraftingText: () => void;
  onDeleteSelected: () => void;
}

export function renderDraftingToolbar(s: ProjectSettings, actions: DraftingToolbarActions): HTMLElement {
  const container = el("div", { class: "line-settings-toolbar", style: `display: ${s.showDraftingToolbar && !s.isCalibrating ? "flex" : "none"}` });

  // Rectangle | Line | Text, styled like the show/hide control: labels when there's room,
  // icons only on small screens (see .appearance-tabs in toolbar.css).
  const modes: { id: "rectangle" | "line" | "text"; icon: string; label: string; shortcut: ShortcutId }[] = [
    { id: "rectangle", icon: "crop_square", label: t("Core.rectangle") || "Rectangle", shortcut: "rectangle" },
    { id: "line", icon: "horizontal_rule", label: t("Core.line") || "Line", shortcut: "line" },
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

  // A selected rectangle's width and height, and a drafted line's length, are edited beside the
  // shape itself (src/components/measure-inputs), so for those the toolbar only offers Delete.
  const delBtn = () => el("button", {
    class: "btn-ghost",
    title: withShortcut(t("Core.delete") || "Delete", "delete"),
    onclick: () => actions.onDeleteSelected()
  }, [el("span", { class: "material-symbols-rounded" }, ["delete"])]);

  if (s.selectedRectangleIndex >= 0) {
    container.append(delBtn());
  } else if (s.selectedDraftingLineIndex >= 0) {
    container.append(delBtn());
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
    // Mode is rectangle, no selection. Show inputs to add at center.
    let addW = 10;
    let addH = 10;
    let addUnit = s.unit;
    
    const wStepper = renderStepper(addW, 1, null, (val) => { addW = val; }, 1);
    const hStepper = renderStepper(addH, 1, null, (val) => { addH = val; }, 1);
    
    const unitDropdown = renderUnitToggle({
      value: addUnit,
      units: IN_CM,
      onChange: (unit) => { addUnit = unit; },
    });

    const addBtn = el("button", {
      class: "btn-primary",
      onclick: () => {
        actions.onAddRectangleAtCenter(addW.toString(), addH.toString(), addUnit);
      }
    }, [t("Core.add") || "Add"]);

    container.append(
      el("div", { class: "control-group" }, [
        el("label", {}, [t("Header.width") || "W:"]),
        wStepper
      ]),
      el("div", { class: "control-group" }, [
        el("label", {}, [t("Header.height") || "H:"]),
        hStepper
      ]),
      unitDropdown,
      addBtn
    );
  }

  return container;
}
