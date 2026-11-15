import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon, type IconName } from "@/lib/icons";
import { state } from "@/state";
import * as Engine from "@/views/project/engine";
import * as Extend from "@/lib/extend/controller";
import { anchoredPopover } from "@/components/anchored-popover";
import { renderSegmentedControl } from "@/components/segmented-control";
import { applyTheme, getLineColour, setLineColour, type LineColour } from "@/lib/theme";

/**
 * The projection's Display panel: overlays and the line colour, changed while you look at the
 * pattern. Each change is kept for next time.
 */
const displayPanel = anchoredPopover();
/** Where the pattern goes, from the calibration rail. */
const projectOnMenu = anchoredPopover();

type OverlayKey = "showGrid" | "showBorder" | "showPaper" | "showFlipLines" | "showWrongSide";
const OVERLAYS: [OverlayKey, IconName, string][] = [
  ["showGrid", "grid_on", "Header.overlayOptionGrid"],
  ["showBorder", "crop_square", "Header.overlayOptionBorder"],
  ["showPaper", "description", "Header.overlayOptionPaper"],
  ["showFlipLines", "add", "Header.overlayOptionFliplines"],
  ["showWrongSide", "texture", "Header.overlayOptionFlippedPattern"],
];

/**
 * A popover's button is drawn again with the view, so a tap on it is outside the popover it
 * opened: the popover closes on the press, and the tap mustn't open it again straight after.
 */
let closedAt = 0;
const justClosed = () => Date.now() - closedAt < 400;

/** Line width and scale: steppers made once per view (so typing isn't cut off), shown in the panel. */
let steppers: HTMLElement[] = [];
let openPanel: HTMLElement | null = null;

/** The project view's line width and scale steppers, for the panel. */
export function setDisplaySteppers(next: HTMLElement[]) {
  steppers = next;
  // The view was drawn again: the open panel takes the new ones.
  if (openPanel?.isConnected) fillDisplayPanel(openPanel);
}

function fillDisplayPanel(panel: HTMLElement) {
  const redraw = () => {
    state.triggerNotify();
    fillDisplayPanel(panel);
  };
  const toggles = OVERLAYS.map(([key, iconName, label]) => {
    const on = !!Engine.settings[key];
    return el("button", {
      type: "button",
      role: "switch",
      "aria-checked": on ? "true" : "false",
      class: `dropdown-item display-toggle display-${key} ${on ? "active" : ""}`,
      onclick: () => {
        Engine.settings[key] = !on;
        Engine.saveSettings();
        redraw();
      },
    }, [icon(iconName), el("span", {}, [t(label)]), icon(on ? "toggle_on" : "toggle_off", { class: "display-toggle-state" })]);
  });
  // Swatches for the line colours: the usual (the theme's) and green.
  const swatch = (colour: LineColour) => () => el("span", { class: `line-colour-swatch is-${colour}` });
  const lineColour = renderSegmentedControl<LineColour>({
    options: [
      { value: "standard", icon: swatch("standard"), label: t("Project.lineColourStandard") },
      { value: "green", icon: swatch("green"), label: t("Project.lineColourGreen") },
    ],
    value: getLineColour(),
    onChange: (colour) => {
      setLineColour(colour);
      applyTheme("project");
      redraw();
    },
    ariaLabel: t("Project.lineColour"),
    size: "md",
    className: "line-colour-toggle",
  });
  // Lines (their colour and width, side by side), then Overlays, then Scale.
  const [lineWidth, ...rest] = steppers;
  panel.replaceChildren(
    el("div", { class: "display-panel-title" }, [t("Project.lines")]),
    el("div", { class: "display-lines-row" }, [lineColour, ...(lineWidth ? [lineWidth] : [])]),
    el("div", { class: "display-panel-title" }, [t("Core.overlays")]),
    ...toggles,
    el("div", { class: "display-panel-title" }, [t("Core.scale")]),
    ...rest,
  );}

/** Opens the Display panel from its rail button (for the scale warning's link). */
export function openDisplayPanel() {
  if (!displayPanel.isOpen()) document.querySelector<HTMLElement>(".btn-display")?.click();
}

/** The rail button that opens the Display panel. It shows a scale that isn't 100%. */
export function renderDisplayButton(patternScale = 100): HTMLElement {
  const open = displayPanel.isOpen();
  const btn: HTMLElement = el("button", {
    class: `btn-ghost btn-display ${open ? "active" : ""}`,
    title: t("Core.display"),
    "data-label": t("Core.display"),
    "aria-haspopup": "dialog",
    "aria-expanded": open ? "true" : "false",
    onclick: () => {
      if (displayPanel.isOpen()) {
        displayPanel.close();
        return;
      }
      if (justClosed()) return;
      const panel = el("div", { class: "dropdown-menu display-panel", role: "dialog", "aria-label": t("Core.display") });
      fillDisplayPanel(panel);
      openPanel = panel;
      btn.classList.add("active");
      // While it's open, a pinch scales the pattern (as the scale toolbar did) instead of zooming.
      Engine.settings.showScaleMenu = true;
      displayPanel.show(panel, btn, () => {
        closedAt = Date.now();
        openPanel = null;
        Engine.settings.showScaleMenu = false;
        document.querySelector(".btn-display")?.classList.remove("active");
      });
    },
  }, [
    icon("tune"),
    ...(patternScale !== 100
      ? [el("span", {
          class: "rail-value-badge",
          title: t("Project.patternScale").replace("{n}", String(Math.round(patternScale))),
        }, [`${Math.round(patternScale)}%`])]
      : []),
  ]);
  return btn;
}

/**
 * Project on: this screen, or extended display (a second window on the projector). Cast comes
 * later. Only where a second window can be opened; otherwise it's always this screen.
 */
export function renderProjectOnButton(): HTMLElement | null {
  if (!Extend.canExtend()) return null;
  const extended = Extend.isExtended();
  const btn: HTMLElement = el("button", {
    class: `rail-btn-labeled btn-extend ${extended ? "active" : ""}`,
    title: t("Extend.projectOn"),
    "aria-label": `${t("Extend.projectOn")}: ${extended ? t("Extend.extendedDisplay") : t("Extend.thisScreen")}`,
    "aria-haspopup": "menu",
    onclick: () => {
      if (projectOnMenu.isOpen()) {
        projectOnMenu.close();
        return;
      }
      if (justClosed()) return;
      const item = (label: string, iconName: IconName, className: string, checked: boolean, run: (() => void) | null) =>
        el("button", {
          type: "button",
          role: "menuitemradio",
          "aria-checked": checked ? "true" : "false",
          class: `dropdown-item ${className} ${checked ? "active" : ""} ${run ? "" : "disabled"}`.trim(),
          ...(run ? {} : { disabled: true }),
          onclick: () => {
            if (!run) return;
            projectOnMenu.close();
            // Straight from the tap, or the browser blocks the second window.
            run();
          },
        }, [icon(iconName), el("span", {}, [label])]);
      const menu = el("div", { class: "dropdown-menu project-on-menu", role: "menu", "aria-label": t("Extend.projectOn") }, [
        el("div", { class: "display-panel-title" }, [t("Extend.projectOn")]),
        item(t("Extend.thisScreen"), "desktop_windows", "project-on-screen", !extended, () => {
          if (Extend.isExtended()) Extend.stopExtend();
        }),
        item(t("Extend.extendedDisplay"), "cast", "project-on-extended", extended, () => {
          if (!Extend.isExtended()) void Extend.startExtend();
        }),
        item(`${t("Extend.cast")} · ${t("Extend.comingSoon")}`, "cast_connected", "project-on-cast", false, null),
      ]);
      projectOnMenu.show(menu, btn, () => { closedAt = Date.now(); });
    },
  }, [
    icon(extended ? "cast_connected" : "desktop_windows"),
    el("span", { class: "rail-btn-label" }, [extended ? t("Extend.extendedShort") : t("Extend.thisScreenShort")]),
  ]);
  return btn;
}
