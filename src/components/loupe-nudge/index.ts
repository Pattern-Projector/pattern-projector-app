import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon, type IconName } from "@/lib/icons";
import { heldNudgePixels } from "@/components/movement-pad";
import "./index.css";

export type NudgeDirection = "up" | "right" | "down" | "left";

/** Each arrow: its way, icon and label. */
const arrows = (): Array<[NudgeDirection, IconName, string]> => [
  ["up", "keyboard_arrow_up", t("MovementPad.up")],
  ["right", "keyboard_arrow_right", t("MovementPad.right")],
  ["down", "keyboard_arrow_down", t("MovementPad.down")],
  ["left", "keyboard_arrow_left", t("MovementPad.left")],
];

/**
 * The four arrows round a loupe, for moving a spot a pixel at a time. Held, an arrow repeats and
 * speeds up; with Shift it goes 10 at a time. `onNudge` gets the way and how many pixels, and
 * `onEnd` is called when an arrow's let go. `stop` ends a nudge that's under way.
 */
export function createLoupeNudgeButtons(
  onNudge: (direction: NudgeDirection, px: number) => void,
  onEnd?: () => void,
): { buttons: HTMLElement[]; stop: () => void } {
  let repeatTimer: ReturnType<typeof setTimeout> | null = null;
  let intervalTimer: ReturnType<typeof setInterval> | null = null;

  const stop = () => {
    const wasNudging = !!repeatTimer || !!intervalTimer;
    if (repeatTimer) clearTimeout(repeatTimer);
    if (intervalTimer) clearInterval(intervalTimer);
    repeatTimer = null;
    intervalTimer = null;
    if (wasNudging) onEnd?.();
  };

  const start = (direction: NudgeDirection, e: PointerEvent) => {
    stop();
    e.preventDefault();
    e.stopPropagation();
    onNudge(direction, e.shiftKey ? 10 : 1);
    let repeatCount = 0;
    repeatTimer = setTimeout(() => {
      intervalTimer = setInterval(() => {
        repeatCount++;
        onNudge(direction, e.shiftKey ? 10 : heldNudgePixels(repeatCount));
      }, 100);
    }, 400);
  };

  // No tooltip: it would cover the loupe. The arrows say which way they go.
  const buttons = arrows().map(([direction, iconName, label]) => {
    const btn = el("button", {
      type: "button",
      class: `btn-ghost icon-only loupe-nudge-btn loupe-nudge-${direction}`,
      "aria-label": label,
      onpointerdown: (e: PointerEvent) => {
        btn.setPointerCapture?.(e.pointerId);
        start(direction, e);
      },
      onpointerup: stop,
      onpointercancel: stop,
      onpointerleave: stop,
      onclick: (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
      },
    }, [icon(iconName)]) as HTMLElement;
    return btn;
  });

  return { buttons, stop };
}
