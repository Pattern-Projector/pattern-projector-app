import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";
import { renderStepper } from "@/components/stepper";
import { renderButton } from "@/components/button";
import { icon, type IconName } from "@/lib/icons";
import * as Engine from "@/views/project/engine";

interface ValueToolbarActions {
  updateTransform: () => void;
  refreshView: () => void;
  recenter: () => void;
  setRotation?: (angleDeg: number) => void;
  toggleRotateMenu?: () => void;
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
  /** Shift and Option (Alt) step further and less far. */
  modifierSteps?: boolean;
  apply: (val: number, typing: boolean) => void;
  /** A Reset button after the stepper. */
  reset?: { title: string; onClick: () => void; isDone?: () => boolean };
  /** A Close button after Reset (for floating toolbars). */
  onClose?: () => void;
  isShown: () => boolean;
  /** In the Display panel, with its name before it, instead of a toolbar beside the rail. */
  label?: string;
  /** An icon for the name, inside the stepper (the name is then its tooltip). */
  labelIcon?: IconName;
}

/**
 * A toolbar with one stepper, and maybe a Reset button. Made once, so typing in it isn't cut off by a
 * redraw. It's pinned beside its rail button (rail-pin.ts), so it isn't dragged on its own.
 */
function createValueToolbar(o: ValueToolbarOptions): ValueToolbar {
  // An icon for a name goes inside the stepper, before the number.
  const stepper = renderStepper(o.value(), o.min, o.max, o.apply, 1, false, undefined, {
    unit: o.unit,
    modifierSteps: o.modifierSteps,
    ...(o.labelIcon ? { prefix: icon(o.labelIcon) } : {}),
  });
  const input = stepper.querySelector("input.stepper-input") as HTMLInputElement;
  const resetBtn = o.reset
    ? renderButton({
        variant: "ghost",
        iconOnly: true,
        className: "value-toolbar-reset",
        icon: "undo",
        title: o.reset.title,
        ariaLabel: o.reset.title,
        label: t("Common.reset"),
        onclick: () => o.reset!.onClick(),
      })
    : null;
  const closeBtn = o.onClose
    ? renderButton({
        variant: "ghost",
        iconOnly: true,
        className: "value-toolbar-close",
        icon: "close",
        title: t("Common.close"),
        ariaLabel: t("Common.close"),
        label: t("Common.close"),
        onclick: () => o.onClose!(),
      })
    : null;
  const controls = [stepper, ...(resetBtn ? [resetBtn] : []), ...(closeBtn ? [closeBtn] : [])];
  // In the Display panel the section's heading names it, so the stepper (and reset after it,
  // for scale) stands alone; the name is its tooltip.
  const root = o.label
    ? el("div", { class: `display-stepper ${o.className}`, role: "group", "aria-label": o.ariaLabel, title: o.label },
        resetBtn ? [stepper, resetBtn] : [stepper])
    : el("div", {
        class: `line-settings-toolbar value-toolbar ${o.className}`,
        role: "toolbar",
        "aria-label": o.ariaLabel,
      }, controls);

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

/**
 * The rotation toolbar (beside the rail), and the scale and line width steppers (in the Display
 * panel): a stepper each, with Reset for rotation and scale.
 */
export function createValueToolbars(s: Engine.ProjectSettings, actions: ValueToolbarActions) {
  const rotate = createValueToolbar({
    className: "rotate-toolbar",
    ariaLabel: t("Header.rotation"),
    value: () => roundAngle(s.rotation),
    min: null,
    max: null,
    unit: "°",
    modifierSteps: true,
    apply: (val) => {
      actions.setRotation?.(val);
      rotate.sync();
    },
    // Back to no turn or flip, centred (as C does).
    reset: { title: withShortcut(t("Common.reset"), "recenter"), onClick: () => actions.recenter() },
    onClose: () => {
      if (actions.toggleRotateMenu) actions.toggleRotateMenu();
      else {
        s.showRotateMenu = false;
        actions.refreshView();
      }
    },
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
    // Back to the pattern's true size.
    reset: { title: t("Common.resetScale"), onClick: () => applyScale(100, false), isDone: () => s.patternScale === 100 },
    isShown: () => true,
    label: t("Core.scale"),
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
    isShown: () => true,
    label: t("Header.lineWeight"),
    labelIcon: "line_weight",
  });

  current = [rotate, scale, lineWeight];
  return { rotate: rotate.root, scale: scale.root, lineWeight: lineWeight.root, sync: syncValueToolbars };
}
