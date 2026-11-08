import { el } from "@/lib/dom";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { withShortcut } from "@/lib/shortcuts";
import { ProjectSettings } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { t } from "@/lib/i18n";
import "@/components/guideline/toolbar.css";
import { renderMirrorNote } from "@/components/mirror-note";

export interface GuidelineToolbarActions {
  onDeleteLine: () => void;
  onAlignToCenter: () => void;
  onFlipAlong: () => void;
  onTranslatePatternByLine: () => void;
  onAddBookmark: () => void;
  onReset?: () => void;
  onRecenter?: () => void;
  onTurnOffMirror?: () => void;
  /** Tapping a straight line in the pattern puts a guideline along it (on or off). */
  snapToLines?: boolean;
  onToggleSnapToLines?: () => void;
}

/** On: a tap on a straight line in the pattern puts a guideline along it (a drag still draws one). */
function snapBtn(on: boolean, onToggle: () => void) {
  return el("button", {
    class: `btn-ghost btn-snap-lines ${on ? "active" : ""}`.trim(),
    title: on ? t("Guideline.snapOn") : t("Guideline.snapOff"),
    "aria-pressed": String(on),
    "data-label": t("Guideline.snapLabel"),
    onclick: () => onToggle(),
  }, [el("svg", { width: "24", height: "24", viewBox: "0 0 24 24", "aria-hidden": "true", style: "fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round;" }, [
    // A line in the pattern, and a guideline laid along it.
    el("path", { d: "M3 17 L21 5", "stroke-dasharray": "2.5 2.5", style: "stroke-width: 1.6" }),
    el("path", { d: "M5 20.5 L21 9.8" }),
    el("circle", { cx: "12", cy: "11", r: "2.6", style: "fill: currentColor; stroke: none" }),
  ])]);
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
  
  const bookmarkBtn = el("button", {
    class: `btn-ghost ${settings.isMirroring ? "disabled" : ""}`,
    disabled: !!settings.isMirroring,
    title: settings.isMirroring ? "Turn off mirror to add guidelines" : "Bookmark Center (Drop 1in Guideline)",
    "data-label": "Bookmark",
    onclick: () => actions.onAddBookmark()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor;" }, [
    el("path", { d: "M200-120v-640q0-33 23.5-56.5T280-840h400q33 0 56.5 23.5T760-760v640L480-240 200-120Zm80-122 200-86 200 86v-518H280v518Z" })
  ])]);

  const delBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: withShortcut("Delete Line", "delete"),
    "data-label": "Delete",
    onclick: () => actions.onDeleteLine()
  }, [el("span", { class: "material-symbols-rounded" }, ["delete"])]);

  const alignBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: withShortcut("Align to Center", "alignCenter"),
    "data-label": "Align",
    onclick: () => actions.onAlignToCenter()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor; stroke: currentColor;" }, [
    el("path", { d: "m621-321-160-160 56-56 64 64v-7c0-66.667-23.5-123.33-70.5-170s-104.17-70-171.5-70c-17.333 0-34.333 2-51 6s-33 10-49 18l-60-60c25.333-14.667 51.333-25.667 78-33s54-11 82-11c89.333 0 165.33 31 228 93s94 137.67 94 227v7l64-64 56 56z" }),
    el("path", { d: "m179-187.12h602", "stroke-width": "83.761" })
  ])]);

  const onReset = actions.onReset ?? actions.onRecenter;
  const resetBtn = onReset
    ? el("button", {
        class: "btn-ghost btn-reset btn-recenter",
        title: withShortcut(t("Header.reset"), "recenter"),
        "data-label": "Reset",
        onclick: () => onReset(),
      }, [el("span", { class: "material-symbols-rounded" }, ["restart_alt"])])
    : null;

  const flipBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: withShortcut("Flip Pattern Along Line", "flipAlong"),
    "data-label": "Flip",
    onclick: () => actions.onFlipAlong()
  }, [el("span", { class: "material-symbols-rounded flip-icon" }, ["flip"])]);

  const moveBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: withShortcut("Move Pattern by Line Length", "moveByLine"),
    "data-label": "Step",
    onclick: () => actions.onTranslatePatternByLine()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor;" }, [
    el("path", { d: "m700-300-57-56 84-84H120v-80h607l-83-84 57-56 179 180-180 180Z" })
  ])]);

  // Length and angle are edited beside the line itself (src/components/measure-inputs).
  // The everyday actions on the left,
  // then Delete (kept away from them), and the rarely needed Bookmark and line count at the end.
  const toolbar = el("div", { class: "line-settings-toolbar guideline-toolbar" }, [
    moveBtn,
    flipBtn,
    alignBtn,
    ...(resetBtn ? [resetBtn] : []),
    delBtn,
    // While mirrored, new guidelines can't be drawn (the far side is a reflection): say so.
    ...(settings.isMirroring && actions.onTurnOffMirror
      ? [renderMirrorNote("New guidelines are off while mirrored", actions.onTurnOffMirror)]
      : []),
    el("div", { class: "guideline-toolbar-end" }, [
      ...(actions.onToggleSnapToLines ? [snapBtn(!!actions.snapToLines, actions.onToggleSnapToLines)] : []),
      bookmarkBtn,
      el("div", { class: "toolbar-text" }, [
        el("span", {}, [settings.lines.length.toString()]),
        el("span", {}, [settings.lines.length === 1 ? "line" : "lines"]),
      ]),
    ]),
  ]);
  attachScrollPersistence(toolbar, "guideline-toolbar", "x");
  makeFloatingDraggable(toolbar, { id: "project-toolbar", orientation: "horizontal" });
  return toolbar;
}
