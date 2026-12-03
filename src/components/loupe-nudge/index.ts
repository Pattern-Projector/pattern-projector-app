import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon, type IconName } from "@/lib/icons";
import { heldNudgePixels } from "@/components/movement-pad";
import { renderButton } from "@/components/button";
import "./index.css";

export type NudgeDirection = "up" | "right" | "down" | "left";

/** Each arrow: its way, icon and label. */
const arrows = (): Array<[NudgeDirection, IconName, string]> => [
  ["up", "nudge_up", t("MovementPad.up")],
  ["right", "nudge_right", t("MovementPad.right")],
  ["down", "nudge_down", t("MovementPad.down")],
  ["left", "nudge_left", t("MovementPad.left")],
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
    const btn = renderButton({
      variant: "ghost",
      iconOnly: true,
      className: `loupe-nudge-btn loupe-nudge-${direction}`,
      icon: iconName,
      ariaLabel: label,
      onclick: (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
      },
    });
    btn.onpointerdown = (e: PointerEvent) => {
      btn.setPointerCapture?.(e.pointerId);
      start(direction, e);
    };
    btn.onpointerup = stop;
    btn.onpointercancel = stop;
    btn.onpointerleave = stop;
    return btn;
  });

  return { buttons, stop };
}

/** How far the Nudge button's middle is from the point. */
const OPEN_DISTANCE = 60;

/**
 * Where the Nudge button goes by a point at `at`: back the way the line came (`from` is the point
 * before), so it's out of the way of the next one, and off to the side so it's not on the line.
 * With no line to go by, up and to the left, clear of the hand.
 */
export function nudgeButtonSpot(
  at: { x: number; y: number },
  from: { x: number; y: number } | null | undefined,
  viewport = { width: window.innerWidth, height: window.innerHeight },
): { x: number; y: number } {
  const back = from && (from.x !== at.x || from.y !== at.y) ? Math.atan2(from.y - at.y, from.x - at.x) : null;
  // Of the two sides of the line, the higher one.
  const angle = back === null
    ? (-3 * Math.PI) / 4
    : [back - Math.PI / 4, back + Math.PI / 4].sort((a, b) => Math.sin(a) - Math.sin(b))[0];
  const edge = 28;
  const spot = (a: number) => ({ x: at.x + OPEN_DISTANCE * Math.cos(a), y: at.y + OPEN_DISTANCE * Math.sin(a) });
  const fits = (p: { x: number; y: number }) =>
    p.x >= edge && p.x <= viewport.width - edge && p.y >= edge && p.y <= viewport.height - edge;
  // At the edge of the screen, the first way round that's on it.
  const turns = [0, 1, -1, 2, -2, 3, -3, 4];
  const found = turns.map((n) => spot(angle + (n * Math.PI) / 4)).find(fits);
  return found ?? spot(angle);
}

/** The small button by a point just placed, which brings up the loupe and its arrows. */
export function createNudgeOpenButton(onOpen: () => void) {
  const button = el("button", {
    type: "button",
    class: "loupe-nudge-open",
    "aria-label": t("Core.nudge"),
    style: "display: none;",
    onclick: (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onOpen();
    },
  }, [icon("open_with")]) as HTMLElement;
  return {
    button,
    placeAt: (at: { x: number; y: number }, from?: { x: number; y: number } | null) => {
      const spot = nudgeButtonSpot(at, from);
      button.style.left = `${spot.x}px`;
      button.style.top = `${spot.y}px`;
      button.style.display = "flex";
    },
    hide: () => {
      button.style.display = "none";
    },
  };
}
