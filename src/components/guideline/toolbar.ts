import { el } from "@/lib/dom";
import { ProjectSettings, Line } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import "@/components/guideline/toolbar.css";

export interface GuidelineToolbarActions {
  onDeleteLine: () => void;
  onAlignToCenter: () => void;
  onFlipAlong: () => void;
  onToggleMirror: (side: "left" | "right") => void;
  onTranslatePatternByLine: () => void;
  onAddBookmark: () => void;
  onUpdateLineDistance: (val: string) => void;
  onUpdateLineAngle: (val: string) => void;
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
    oninput: (e: Event) => {
      const val = (e.target as HTMLInputElement).value;
      actions.onUpdateLineDistance(val);
    }
  }) as HTMLInputElement;

  const angleInput = el("input", {
    type: "text",
    value: selectedLine ? actions.getTransformedLineAngle(selectedLine).toString() : "",
    disabled: !selectedLine,
    class: "technical-input angle-input",
    oninput: (e: Event) => {
      const val = (e.target as HTMLInputElement).value;
      actions.onUpdateLineAngle(val);
    }
  }) as HTMLInputElement;

  const bookmarkBtn = el("button", {
    class: `btn-ghost ${settings.isMirroring ? "disabled" : ""}`,
    disabled: !!settings.isMirroring,
    title: settings.isMirroring ? "Mirror active (turn off mirror to add guidelines)" : "Bookmark Center (Drop 1in Guideline)",
    onclick: () => actions.onAddBookmark()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor;" }, [
    el("path", { d: "M200-120v-640q0-33 23.5-56.5T280-840h400q33 0 56.5 23.5T760-760v640L480-240 200-120Zm80-122 200-86 200 86v-518H280v518Z" })
  ])]);

  const delBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: "Delete Line (Del/⌫)",
    onclick: () => actions.onDeleteLine()
  }, [el("span", { class: "material-symbols-rounded" }, ["delete"])]);

  const alignBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: "Align to Center (A)",
    onclick: () => actions.onAlignToCenter()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor; stroke: currentColor;" }, [
    el("path", { d: "m621-321-160-160 56-56 64 64v-7c0-66.667-23.5-123.33-70.5-170s-104.17-70-171.5-70c-17.333 0-34.333 2-51 6s-33 10-49 18l-60-60c25.333-14.667 51.333-25.667 78-33s54-11 82-11c89.333 0 165.33 31 228 93s94 137.67 94 227v7l64-64 56 56z" }),
    el("path", { d: "m179-187.12h602", "stroke-width": "83.761" })
  ])]);

  const flipBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: "Flip Pattern Along Line (F)",
    onclick: () => actions.onFlipAlong()
  }, [el("span", { class: "material-symbols-rounded flip-icon" }, ["flip"])]);

  const mirrorLeftBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""} ${settings.isMirroring && settings.mirrorSide === "left" ? "active" : ""}`,
    disabled: !selectedLine,
    title: "Mirror Pattern Left",
    onclick: () => actions.onToggleMirror("left")
  }, [el("svg", {
    width: "24",
    height: "24",
    viewBox: "0 -960 960 960",
    style: "overflow: visible;"
  }, [
    el("line", { x1: "480", y1: "-860", x2: "480", y2: "-100", stroke: "currentColor", "stroke-width": "72", "stroke-linecap": "round" }),
    el("path", { d: "M 360 -780 L 140 -180 L 360 -180", fill: "none", stroke: "currentColor", "stroke-width": "72", "stroke-linejoin": "round", "stroke-linecap": "round" }),
    el("path", { transform: "translate(960, 0) scale(-1, 1)", d: "M 360 -780 L 140 -180 L 360 -180", fill: "none", stroke: "currentColor", "stroke-width": "72", "stroke-linejoin": "round", "stroke-linecap": "round", "stroke-dasharray": "1 115" })
  ])]);

  const mirrorRightBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""} ${settings.isMirroring && settings.mirrorSide === "right" ? "active" : ""}`,
    disabled: !selectedLine,
    title: "Mirror Pattern Right",
    onclick: () => actions.onToggleMirror("right")
  }, [el("svg", {
    width: "24",
    height: "24",
    viewBox: "0 -960 960 960",
    style: "overflow: visible;"
  }, [
    el("line", { x1: "480", y1: "-860", x2: "480", y2: "-100", stroke: "currentColor", "stroke-width": "72", "stroke-linecap": "round" }),
    el("path", { d: "M 360 -780 L 140 -780 L 360 -180", fill: "none", stroke: "currentColor", "stroke-width": "72", "stroke-linejoin": "round", "stroke-linecap": "round", "stroke-dasharray": "1 115" }),
    el("path", { transform: "translate(960, 0) scale(-1, 1)", d: "M 360 -780 L 140 -780 L 360 -180", fill: "none", stroke: "currentColor", "stroke-width": "72", "stroke-linejoin": "round", "stroke-linecap": "round" })
  ])]);

  const moveBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: "Move Pattern by Line Length (T)",
    onclick: () => actions.onTranslatePatternByLine()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor;" }, [
    el("path", { d: "m700-300-57-56 84-84H120v-80h607l-83-84 57-56 179 180-180 180Z" })
  ])]);

  const toolbar = el("div", { class: "line-settings-toolbar guideline-toolbar" }, [
    bookmarkBtn,
    el("div", { class: "toolbar-text" }, [
      el("span", {}, [settings.lines.length.toString()]),
      el("span", {}, [settings.lines.length === 1 ? "line" : "lines"]),
    ]),
    delBtn,
    alignBtn,
    flipBtn,
    mirrorLeftBtn,
    mirrorRightBtn,
    moveBtn,
    el("div", { class: "input-group" }, [
      distanceInput,
      el("span", {}, [selectedLine ? selectedLine.unit : settings.unit]),
    ]),
    el("div", { class: "input-group" }, [
      angleInput,
      el("span", {}, ["°"]),
    ])
  ]);
  attachScrollPersistence(toolbar, "guideline-toolbar", "x");
  return toolbar;
}
