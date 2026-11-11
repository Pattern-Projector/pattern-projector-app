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
  onTranslatePatternByLine: () => void;
  onTurnOffMirror?: () => void;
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

  const delBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: withShortcut(t("Guideline.delete"), "delete"),
    "data-label": t("Core.delete"),
    onclick: () => actions.onDeleteLine()
  }, [el("span", { class: "material-symbols-rounded" }, ["delete"])]);

  const alignBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: withShortcut(t("Guideline.align"), "alignCenter"),
    "data-label": t("Guideline.alignLabel"),
    onclick: () => actions.onAlignToCenter()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor; stroke: currentColor;" }, [
    el("path", { d: "m621-321-160-160 56-56 64 64v-7c0-66.667-23.5-123.33-70.5-170s-104.17-70-171.5-70c-17.333 0-34.333 2-51 6s-33 10-49 18l-60-60c25.333-14.667 51.333-25.667 78-33s54-11 82-11c89.333 0 165.33 31 228 93s94 137.67 94 227v7l64-64 56 56z" }),
    el("path", { d: "m179-187.12h602", "stroke-width": "83.761" })
  ])]);

  const moveBtn = el("button", {
    class: `btn-ghost ${!selectedLine ? "disabled" : ""}`,
    disabled: !selectedLine,
    title: withShortcut(t("Guideline.step"), "moveByLine"),
    "data-label": t("Guideline.stepLabel"),
    onclick: () => actions.onTranslatePatternByLine()
  }, [el("svg", { width: "24", height: "24", viewBox: "0 -960 960 960", style: "fill: currentColor;" }, [
    el("path", { d: "m700-300-57-56 84-84H120v-80h607l-83-84 57-56 179 180-180 180Z" })
  ])]);

  // Length and angle are edited beside the line itself (src/components/measure-inputs).
  const toolbar = el("div", { class: "line-settings-toolbar guideline-toolbar" }, [
    moveBtn,
    alignBtn,
    delBtn,
    // While mirrored, new guidelines can't be drawn (the far side is a reflection): say so.
    ...(settings.isMirroring && actions.onTurnOffMirror
      ? [renderMirrorNote(t("Guideline.offMirrored"), actions.onTurnOffMirror)]
      : []),
  ]);
  attachScrollPersistence(toolbar, "guideline-toolbar", "x");
  makeFloatingDraggable(toolbar, { id: "project-toolbar", orientation: "horizontal" });
  return toolbar;
}
