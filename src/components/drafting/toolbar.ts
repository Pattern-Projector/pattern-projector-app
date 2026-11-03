import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderStepper } from "@/components/stepper";
import { renderDropdown } from "@/components/dropdown";
import type { ProjectSettings } from "@/views/project/engine";

export interface DraftingToolbarActions {
  onSetMode: (mode: "none" | "rectangle" | "line" | "text") => void;
  onAddRectangleAtCenter: (w: string, h: string, unit: "in" | "cm") => void;
  onUpdateDraftingLineDimensions: (length: string, weight: string) => void;
  onUpdateDraftingTextFontSize: (size: string) => void;
  onUpdateDraftingTextContent: (text: string) => void;
  onDeleteSelected: () => void;
}

export function renderDraftingToolbar(s: ProjectSettings, actions: DraftingToolbarActions): HTMLElement {
  const container = el("div", { class: "line-settings-toolbar", style: `display: ${s.showDraftingToolbar && !s.isCalibrating ? "flex" : "none"}` });

  const rectBtn = el("button", {
    class: `btn-ghost ${s.draftingMode === "rectangle" ? "active" : ""}`,
    title: `${t("Core.rectangle") || "Rectangle"} (1)`,
    onclick: () => actions.onSetMode(s.draftingMode === "rectangle" ? "none" : "rectangle")
  }, [el("span", { class: "material-symbols-rounded" }, ["crop_square"])]);

  const lineBtn = el("button", {
    class: `btn-ghost ${s.draftingMode === "line" ? "active" : ""}`,
    title: `${t("Core.line") || "Line"} (2)`,
    onclick: () => actions.onSetMode(s.draftingMode === "line" ? "none" : "line")
  }, [el("span", { class: "material-symbols-rounded" }, ["horizontal_rule"])]);

  const textBtn = el("button", {
    class: `btn-ghost ${s.draftingMode === "text" ? "active" : ""}`,
    title: `${t("Core.text") || "Text"} (3)`,
    onclick: () => actions.onSetMode(s.draftingMode === "text" ? "none" : "text")
  }, [el("span", { class: "material-symbols-rounded" }, ["title"])]);

  container.append(rectBtn, lineBtn, textBtn);

  // A selected rectangle's width and height, and a drafted line's length, are edited beside the
  // shape itself (src/components/measure-inputs); the toolbar keeps the rest.
  const delBtn = () => el("button", {
    class: "btn-ghost",
    title: `${t("Core.delete") || "Delete"} (Del/⌫)`,
    onclick: () => actions.onDeleteSelected()
  }, [el("span", { class: "material-symbols-rounded" }, ["delete"])]);

  if (s.selectedRectangleIndex >= 0) {
    container.append(delBtn());
  } else if (s.selectedDraftingLineIndex >= 0) {
    const line = s.draftingLines[s.selectedDraftingLineIndex];
    const wStepper = renderStepper(line.lineWeight || 2, 0.5, null, (val) => {
      actions.onUpdateDraftingLineDimensions("", val.toString());
    }, 0.5);

    container.append(
      el("div", { class: "control-group" }, [
        el("label", {}, [t("Header.lineWeight") || "Weight:"]),
        wStepper
      ]),
      delBtn()
    );
  } else if (s.selectedDraftingTextIndex >= 0) {
    const textObj = s.draftingTexts[s.selectedDraftingTextIndex];
    
    const textInput = el("input", {
      type: "text",
      class: "toolbar-text-input technical-input",
      style: "width: 150px;",
      value: textObj.text,
      oninput: (e: Event) => actions.onUpdateDraftingTextContent((e.target as HTMLInputElement).value)
    });

    const sStepper = renderStepper(textObj.fontSize, 1, null, (val) => {
      actions.onUpdateDraftingTextFontSize(val.toString());
    }, 1);

    const delBtn = el("button", {
      class: "btn-ghost",
      title: `${t("Core.delete") || "Delete"} (Del/⌫)`,
      onclick: () => actions.onDeleteSelected()
    }, [el("span", { class: "material-symbols-rounded" }, ["delete"])]);

    container.append(
      el("div", { class: "control-group" }, [
        textInput
      ]),
      el("div", { class: "control-group" }, [
        el("label", {}, [t("Header.fontSize") || "Size:"]),
        sStepper
      ]),
      delBtn
    );
  } else if (s.draftingMode === "rectangle") {
    // Mode is rectangle, no selection. Show inputs to add at center.
    let addW = 10;
    let addH = 10;
    let addUnit = s.unit;
    
    const wStepper = renderStepper(addW, 1, null, (val) => { addW = val; }, 1);
    const hStepper = renderStepper(addH, 1, null, (val) => { addH = val; }, 1);
    
    const unitDropdown = renderDropdown(
      [
        { value: "in", label: "in" },
        { value: "cm", label: "cm" }
      ],
      addUnit,
      (val) => { addUnit = val as "in" | "cm"; }
    );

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
