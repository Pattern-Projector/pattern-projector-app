import { el } from "@/lib/dom";
import { ProjectSettings, Line } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { evaluateMath } from "@/components/stepper";
import { t } from "@/lib/i18n";
import "@/components/guideline/toolbar.css";

export interface GuidelineToolbarActions {
  onDeleteLine: () => void;
  onAlignToCenter: () => void;
  onFlipAlong: () => void;
  onTranslatePatternByLine: () => void;
  onAddBookmark: () => void;
  onUpdateLineDistance: (val: string) => void;
  onUpdateLineAngle: (val: string) => void;
  onToggleLineUnit?: () => void;
  onRecenter?: () => void;
  getTransformedLineAngle: (line: Line) => number;
}

export function renderGuidelineToolbar(
  settings: ProjectSettings,
  actions: GuidelineToolbarActions
) {
  if (!settings.showGuideline || settings.isCalibrating) {
    return el("div", { style: "display: none" });
  }

  const selectedLine = settings.selectedLineIndex >= 0 && settings.selectedLineIndex < settings.lines.length
    ? settings.lines[settings.selectedLineIndex]
    : null;
  
  const distanceInput = el("input", {
    type: "text",
    value: selectedLine ? selectedLine.distance : "",
    disabled: !selectedLine,
    class: "technical-input distance-input",
    title: "Length. Math works, e.g. 1+1/2",
    oninput: (e: Event) => {
      const val = (e.target as HTMLInputElement).value;
      actions.onUpdateLineDistance(val);
    }
  }) as HTMLInputElement;
  // On Enter or leaving the box, replace typed math (e.g. "1+1/2") with its result.
  const settleDistance = () => {
    const num = evaluateMath(distanceInput.value, true);
    if (num === null || !(num > 0)) return;
    const value = String(Number(num.toFixed(3)));
    distanceInput.value = value;
    actions.onUpdateLineDistance(value);
  };
  distanceInput.addEventListener("change", settleDistance);
  distanceInput.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      settleDistance();
      distanceInput.blur();
    }
  });

  const angleInput = el("input", {
    type: "text",
    value: selectedLine ? actions.getTransformedLineAngle(selectedLine).toString() : "",
    disabled: !selectedLine,
    class: "technical-input angle-input",
    title: "Angle in degrees. Math works, e.g. 90+45",
    oninput: (e: Event) => {
      const val = (e.target as HTMLInputElement).value;
      actions.onUpdateLineAngle(val);
    },
  }) as HTMLInputElement;
  // On Enter or leaving the box, replace typed math (e.g. "90+45") with its result.
  const settleAngle = () => {
    const raw = evaluateMath(angleInput.value, true);
    if (raw === null || !selectedLine) return;
    actions.onUpdateLineAngle(angleInput.value);
    angleInput.value = actions.getTransformedLineAngle(selectedLine).toString();
  };
  angleInput.addEventListener("change", settleAngle);
  angleInput.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      settleAngle();
      angleInput.blur();
    }
  });

  const lineUnit = selectedLine ? selectedLine.unit : settings.unit;
  const unitBtn = el("button", {
    class: `btn-ghost unit-toggle-btn ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine || !actions.onToggleLineUnit,
    title: lineUnit === "cm" ? "Switch to inches" : "Switch to centimetres",
    onclick: () => actions.onToggleLineUnit?.(),
  }, [lineUnit]);

  const bookmarkBtn = el("button", {
    class: `btn-ghost ${settings.isMirroring ? "disabled" : ""}`,
    disabled: !!settings.isMirroring,
    title: settings.isMirroring ? "Mirror active (turn off mirror to add guidelines)" : "Bookmark Center (Drop 1in Guideline)",
    "data-label": "Bookmark",
    onclick: () => actions.onAddBookmark()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor;" }, [
    el("path", { d: "M200-120v-640q0-33 23.5-56.5T280-840h400q33 0 56.5 23.5T760-760v640L480-240 200-120Zm80-122 200-86 200 86v-518H280v518Z" })
  ])]);

  const delBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: "Delete Line (Del/⌫)",
    "data-label": "Delete",
    onclick: () => actions.onDeleteLine()
  }, [el("span", { class: "material-symbols-rounded" }, ["delete"])]);

  const alignBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: "Align to Center (A)",
    "data-label": "Align",
    onclick: () => actions.onAlignToCenter()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor; stroke: currentColor;" }, [
    el("path", { d: "m621-321-160-160 56-56 64 64v-7c0-66.667-23.5-123.33-70.5-170s-104.17-70-171.5-70c-17.333 0-34.333 2-51 6s-33 10-49 18l-60-60c25.333-14.667 51.333-25.667 78-33s54-11 82-11c89.333 0 165.33 31 228 93s94 137.67 94 227v7l64-64 56 56z" }),
    el("path", { d: "m179-187.12h602", "stroke-width": "83.761" })
  ])]);

  const recenterBtn = actions.onRecenter
    ? el("button", {
        class: "btn-ghost btn-recenter",
        title: `${t("Header.recenter")} (C)`,
        onclick: () => actions.onRecenter?.(),
      }, [el("span", { class: "material-symbols-rounded" }, ["center_focus_strong"])])
    : null;

  const flipBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: "Flip Pattern Along Line (F)",
    "data-label": "Flip",
    onclick: () => actions.onFlipAlong()
  }, [el("span", { class: "material-symbols-rounded flip-icon" }, ["flip"])]);

  const moveBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: "Move Pattern by Line Length (T)",
    "data-label": "Step",
    onclick: () => actions.onTranslatePatternByLine()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor;" }, [
    el("path", { d: "m700-300-57-56 84-84H120v-80h607l-83-84 57-56 179 180-180 180Z" })
  ])]);

  // Most important on the left: the selected line's measurements, then the everyday actions,
  // then Delete (kept away from them), and the rarely needed Bookmark and line count at the end.
  const toolbar = el("div", { class: "line-settings-toolbar guideline-toolbar" }, [
    el("div", { class: "input-group" }, [
      distanceInput,
      unitBtn,
    ]),
    el("div", { class: "input-group" }, [
      angleInput,
      el("span", {}, ["°"]),
    ]),
    moveBtn,
    flipBtn,
    alignBtn,
    ...(recenterBtn ? [recenterBtn] : []),
    delBtn,
    el("div", { class: "guideline-toolbar-end" }, [
      bookmarkBtn,
      el("div", { class: "toolbar-text" }, [
        el("span", {}, [settings.lines.length.toString()]),
        el("span", {}, [settings.lines.length === 1 ? "line" : "lines"]),
      ]),
    ]),
  ]);
  attachScrollPersistence(toolbar, "guideline-toolbar", "x");
  return toolbar;
}
