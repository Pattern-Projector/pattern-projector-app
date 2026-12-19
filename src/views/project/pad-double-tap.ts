import * as Engine from "@/views/project/engine";
import type { ProjectContext } from "./types";

/** Two taps closer together than this (ms, px) are a double tap; a tap moves less than TAP_SLOP_PX. */
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_PX = 30;
const TAP_SLOP_PX = 10;

/**
 * A double tap (or double click) on the pattern or grid brings the nudge pad there, out from
 * wherever it was put away. Not on the toolbars, or while a tool that's drawing with taps is on.
 */
export function setupPadDoubleTap(container: HTMLElement, movementPad: HTMLElement & { bringTo?: (x: number, y: number) => void }, ctx: ProjectContext) {
  let press: { x: number; y: number; time: number } | null = null;
  let lastTap: { x: number; y: number; time: number } | null = null;
  container.addEventListener("pointerdown", (e: PointerEvent) => {
    press = e.isPrimary ? { x: e.clientX, y: e.clientY, time: e.timeStamp } : null;
  }, true);
  container.addEventListener("pointerup", (e: PointerEvent) => {
    const s = Engine.settings;
    const target = e.target as Element | null;
    const isTap = !!press && e.isPrimary && Math.hypot(e.clientX - press.x, e.clientY - press.y) < TAP_SLOP_PX;
    press = null;
    const drawing = s.showGuideline || s.showDraftingToolbar || s.isMagnifying;
    const onControl = !!target?.closest?.(
      "button, input, textarea, select, .unit-dropdown, .unit-menu, .movement-pad, .measure-inputs, .line-settings-toolbar, .mirror-chip, .calibrate-stepper"
    );
    if (!isTap || drawing || onControl) {
      lastTap = null;
      return;
    }
    const tap = { x: e.clientX, y: e.clientY, time: e.timeStamp };
    if (lastTap && tap.time - lastTap.time < DOUBLE_TAP_MS && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < DOUBLE_TAP_PX) {
      lastTap = null;
      s.showMovement = true;
      Engine.saveSettings();
      ctx.refreshView();
      movementPad.bringTo?.(tap.x, tap.y);
      return;
    }
    lastTap = tap;
  }, true);
}
