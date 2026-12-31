import { el, isNativeApp } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon, type IconName } from "@/lib/icons";
import { renderButton } from "@/components/button";
import * as Engine from "@/views/project/engine";
import * as Extend from "@/lib/extend/controller";
import { anchoredPopover } from "@/components/anchored-popover";
import { renderSegmentedControl } from "@/components/segmented-control";
import { getLineColour, setLineColour, type LineColour } from "@/lib/theme";

/**
 * The projection's Display panel: overlays and the line colour, changed while you look at the
 * pattern. Each change is kept for next time.
 */
const displayPanel = anchoredPopover();
/** Where the pattern goes, from the calibration toolbar. */
const projectOnMenu = anchoredPopover();

type OverlayKey = "showGrid" | "showWrongSide";
const OVERLAYS: [OverlayKey, IconName, string][] = [
  ["showGrid", "grid_on", "Header.overlayOptionGrid"],
  ["showWrongSide", "texture", "Header.overlayOptionFlippedPattern"],
];

const LINE_COLOURS: LineColour[] = ["light", "dark", "green"];

export function lineColourLabel(colour: LineColour): string {
  if (colour === "dark") return t("Project.lineColourDark");
  if (colour === "green") return t("Project.lineColourGreen");
  return t("Project.lineColourLight");
}

/** Drop-half icon showing the background (left half) and line (right half) colours for a projection mode. */
export function colourModeIcon(colour: LineColour): HTMLElement {
  const span = el("span", {
    class: `icon line-colour-drop is-${colour}`,
    "data-icon": "drop_half",
    "aria-hidden": "true",
  });
  span.innerHTML =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" fill="currentColor">` +
    `<path class="colour-drop-bg" d="M128,16S48,72,48,144a80,80,0,0,0,80,80V16Z"/>` +
    `<path class="colour-drop-line" d="M208,144a80,80,0,0,1-80,80V16S208,72,208,144Z"/>` +
    `<path d="M174,47.75a254.19,254.19,0,0,0-41.45-38.3,8,8,0,0,0-9.18,0A254.19,254.19,0,0,0,82,47.75C54.51,79.32,40,112.6,40,144a88,88,0,0,0,176,0C216,112.6,201.49,79.32,174,47.75ZM56,144c0-50,42.26-92.71,64-111.4V215.54A72.08,72.08,0,0,1,56,144Zm80,71.54V32.6C157.74,51.29,200,94,200,144A72.08,72.08,0,0,1,136,215.54Z"/>` +
    `</svg>`;
  return span;
}

/**
 * A popover's button is drawn again with the view, so a tap on it is outside the popover it
 * opened: the popover closes on the press, and the tap mustn't open it again straight after.
 */
let closedAt = 0;
const justClosed = () => Date.now() - closedAt < 400;

/** Line width and scale: steppers made once per view (so typing isn't cut off), shown in the panel. */
let steppers: HTMLElement[] = [];
let openPanel: HTMLElement | null = null;
let openRefresh: (() => void) | undefined;

export function closeDisplayPanel() {
  displayPanel.close();
  projectOnMenu.close();
  openPanel = null;
  openRefresh = undefined;
}

/** The project view's line width and scale steppers, for the panel. */
export function setDisplaySteppers(next: HTMLElement[]) {
  steppers = next;
  // The view was drawn again: the open panel takes the new ones.
  if (openPanel?.isConnected) fillDisplayPanel(openPanel, openRefresh);
}

function fillDisplayPanel(panel: HTMLElement, onRefresh?: () => void) {
  const redraw = () => {
    onRefresh?.();
    fillDisplayPanel(panel, onRefresh);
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
  const lineColour = renderSegmentedControl<LineColour>({
    options: LINE_COLOURS.map((value) => ({
      value,
      icon: () => colourModeIcon(value),
      label: lineColourLabel(value),
    })),
    value: getLineColour(),
    onChange: (colour) => {
      setLineColour(colour);
      redraw();
    },
    ariaLabel: t("Project.lineColour"),
    className: "line-colour-toggle",
  });
  // Lines (colour picker, then line weight below it), then Overlays, then Scale.
  const [lineWidth, ...rest] = steppers;
  panel.replaceChildren(
    el("div", { class: "display-panel-title" }, [t("Project.lines")]),
    el("div", { class: "display-lines-row" }, [lineColour, ...(lineWidth ? [lineWidth] : [])]),
    el("div", { class: "display-panel-title" }, [t("Core.overlays")]),
    ...toggles,
    el("div", { class: "display-panel-title" }, [t("Core.scale")]),
    ...rest,
  );
}

/** The rail button that opens the Display panel. It shows a scale that isn't 100%. */
export function renderDisplayButton(patternScale = 100, onRefresh?: () => void): HTMLElement {
  const open = displayPanel.isOpen();
  const btn = renderButton({
    variant: "ghost",
    className: "btn-display has-popover",
    icon: "tune",
    title: t("Core.display"),
    label: t("Core.display"),
    active: open,
    onclick: () => {
      if (displayPanel.isOpen()) {
        displayPanel.close();
        return;
      }
      if (justClosed()) return;
      const panel = el("div", { class: "dropdown-menu display-panel", role: "dialog", "aria-label": t("Core.display") });
      openPanel = panel;
      openRefresh = onRefresh;
      fillDisplayPanel(panel, onRefresh);
      btn.classList.add("active");
      // While it's open, a pinch scales the pattern (as the scale toolbar did) instead of zooming.
      Engine.settings.showScaleMenu = true;
      displayPanel.show(panel, btn, () => {
        closedAt = Date.now();
        openPanel = null;
        openRefresh = undefined;
        Engine.settings.showScaleMenu = false;
        document.querySelector(".btn-display")?.classList.remove("active");
      });
    },
  });
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  if (patternScale !== 100) {
    btn.appendChild(
      el("span", {
        class: "rail-value-badge",
        title: t("Project.patternScale").replace("{n}", String(Math.round(patternScale))),
      }, [`${Math.round(patternScale)}%`]),
    );
  }
  return btn;
}

/**
 * The Project from popover in the apps: there's nothing to choose, as the app uses a projector by
 * itself once it's connected, so it says that, or that one is.
 */
function showAppProjectFrom(btn: HTMLElement) {
  const panel = el("div", { class: "dropdown-menu project-on-menu", role: "dialog", "aria-label": t("Extend.projectFrom"), tabindex: "-1" }, [
    el("div", { class: "display-panel-title" }, [t("Extend.projectFrom")]),
    el("p", { class: "project-on-note" }, [t(Extend.isExtended() ? "Extend.appConnected" : "Extend.appConnect")]),
  ]);
  projectOnMenu.show(panel, btn, () => { closedAt = Date.now(); });
  // Nothing in it to go to, so it takes the focus itself, for screen readers to read it.
  panel.focus({ preventScroll: true });
}

/**
 * Project on: this screen, or extended display (a second window on the projector). Cast comes
 * later. In the apps, it explains how a projector connects instead. Not there in a browser that
 * can't open a second window.
 */
export function renderProjectOnButton(): HTMLElement | null {
  const native = isNativeApp();
  if (!native && !Extend.canExtend()) return null;
  const extended = Extend.isExtended();
  const label = `${t("Extend.projectFrom")}: ${t(!extended ? "Extend.thisScreen" : native ? "Extend.projectorTitle" : "Extend.extendedDisplay")}`;
  const btn = renderButton({
    variant: "ghost",
    className: "btn-extend has-popover",
    icon: extended ? "launch" : "desktop_windows",
    title: label,
    ariaLabel: label,
    label: t("Extend.projectFrom"),
    active: extended,
    onclick: () => {
      if (projectOnMenu.isOpen()) {
        projectOnMenu.close();
        return;
      }
      if (justClosed()) return;
      if (native) {
        showAppProjectFrom(btn);
        return;
      }
      const item = (label: string, iconName: IconName, className: string, checked: boolean, run: () => void) =>
        el("button", {
          type: "button",
          role: "menuitemradio",
          "aria-checked": checked ? "true" : "false",
          class: `dropdown-item ${className} ${checked ? "active" : ""}`.trim(),
          onclick: () => {
            projectOnMenu.close();
            run();
          },
        }, [icon(iconName), el("span", {}, [label])]);
      const menu = el("div", { class: "dropdown-menu project-on-menu", role: "menu", "aria-label": t("Extend.projectFrom") }, [
        el("div", { class: "display-panel-title" }, [t("Extend.projectFrom")]),
        item(t("Extend.thisScreen"), "desktop_windows", "project-on-screen", !extended, () => {
          if (Extend.isExtended()) Extend.stopExtend();
        }),
        item(t("Extend.extendedDisplay"), "launch", "project-on-extended", extended, () => {
          if (!Extend.isExtended()) void Extend.startExtend();
        }),
      ]);
      projectOnMenu.show(menu, btn, () => { closedAt = Date.now(); });
    },
  });
  btn.setAttribute("aria-haspopup", native ? "dialog" : "menu");
  return btn;
}
