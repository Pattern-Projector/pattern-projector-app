import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";
import { renderStepper } from "@/components/stepper";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import * as Engine from "@/views/project/engine";

interface ValueToolbarActions {
  updateTransform: () => void;
  refreshView: () => void;
  recenter: () => void;
  setRotation?: (angleDeg: number) => void;
}

interface ValueToolbar {
  root: HTMLElement;
  sync: () => void;
}

interface ValueToolbarOptions {
  className: string;
  ariaLabel: string;
  value: () => number;
  min: number | null;
  max: number | null;
  /** The unit after the number. */
  unit?: string;
  apply: (val: number, typing: boolean) => void;
  /** A Reset button after the stepper. */
  reset?: { title: string; onClick: () => void; isDone?: () => boolean };
  isShown: () => boolean;
}

/** A toolbar with one stepper, and maybe a Reset button. Made once, so typing in it isn't cut off by a redraw. */
function createValueToolbar(o: ValueToolbarOptions): ValueToolbar {
  const stepper = renderStepper(o.value(), o.min, o.max, o.apply, 1, false, undefined, { unit: o.unit });
  const input = stepper.querySelector("input.stepper-input") as HTMLInputElement;
  const resetBtn = o.reset
    ? el("button", {
        class: "btn-ghost value-toolbar-reset",
        type: "button",
        title: o.reset.title,
        onclick: () => o.reset!.onClick(),
      }, [t("Common.reset")]) as HTMLButtonElement
    : null;
  const root = el("div", {
    class: `line-settings-toolbar value-toolbar ${o.className}`,
    role: "toolbar",
    "aria-label": o.ariaLabel,
  }, resetBtn ? [stepper, resetBtn] : [stepper]);
  makeFloatingDraggable(root, { id: "project-toolbar", orientation: "horizontal" });

  const sync = () => {
    root.style.display = o.isShown() ? "flex" : "none";
    if (document.activeElement !== input) input.value = String(o.value());
    if (resetBtn) {
      const done = o.reset!.isDone?.() ?? false;
      resetBtn.disabled = done;
      resetBtn.classList.toggle("disabled", done);
    }
  };
  sync();
  return { root, sync };
}

const roundAngle = (deg: number) => Math.round((((deg % 360) + 360) % 360) * 10) / 10;

/** The toolbars, so a pinch that scales the pattern can update their numbers. */
let current: ValueToolbar[] = [];

/** Puts the numbers in the rotation, scale and line width toolbars in step with the pattern. */
export function syncValueToolbars() {
  current.forEach((bar) => bar.sync());
}

/** The rotation, scale and line width toolbars: a stepper each, with Reset for rotation and scale. */
export function createValueToolbars(s: Engine.ProjectSettings, actions: ValueToolbarActions) {
  const rotate = createValueToolbar({
    className: "rotate-toolbar",
    ariaLabel: t("Header.rotation"),
    value: () => roundAngle(s.rotation),
    min: null,
    max: null,
    unit: "°",
    apply: (val) => {
      actions.setRotation?.(val);
      rotate.sync();
    },
    // Back to no turn or flip, centred (as C does).
    reset: { title: withShortcut(t("Common.reset"), "recenter"), onClick: () => actions.recenter() },
    isShown: () => !!s.showRotateMenu && !s.isCalibrating,
  });

  const applyScale = (val: number, typing: boolean) => {
    s.patternScale = Math.max(1, Math.min(1000, Math.round(val * 10) / 10));
    Engine.session.isScaleWarningDismissed = false;
    actions.updateTransform();
    Engine.saveSettings();
    scale.sync();
    // The rail's badge and the warning, once the number's settled.
    if (!typing) actions.refreshView();
  };
  const scale = createValueToolbar({
    className: "scale-toolbar",
    ariaLabel: t("Core.scale"),
    value: () => s.patternScale || 100,
    min: 1,
    max: 1000,
    unit: "%",
    apply: applyScale,
    reset: { title: t("Common.resetScale"), onClick: () => applyScale(100, false), isDone: () => s.patternScale === 100 },
    isShown: () => !!s.showScaleMenu && !s.isCalibrating,
  });

  // How thick the pattern's lines are projected. It thickens the dark parts of images to match.
  const applyLineWeight = (val: number, typing: boolean) => {
    s.lineWeight = val;
    actions.updateTransform();
    Engine.saveSettings();
    lineWeight.sync();
    if (!typing) actions.refreshView();
  };
  const lineWeight = createValueToolbar({
    className: "line-weight-toolbar",
    ariaLabel: t("Header.lineWeight"),
    value: () => s.lineWeight,
    min: 1,
    max: 10,
    apply: applyLineWeight,
    isShown: () => !!s.showLineWeightMenu && !s.isCalibrating,
  });

  current = [rotate, scale, lineWeight];
  return { rotate: rotate.root, scale: scale.root, lineWeight: lineWeight.root, sync: syncValueToolbars };
}
