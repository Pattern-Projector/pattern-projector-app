import * as Engine from "@/views/project/engine";
import * as Extend from "@/lib/extend/controller";
import { syncValueToolbars } from "../value-toolbars";
import type { GestureEnv } from "./env";

/** Scrolling and zooming the pattern: two fingers, the wheel, a pinch, and a tap on the overview. */
export function createView(env: GestureEnv, onTwoFingerPan: () => void) {
  const { ctx, workspace } = env;
  const { state: vs, callbacks } = ctx;

  let wheelSaveTimeout: ReturnType<typeof setTimeout> | null = null;

  /** Moves the pattern by (dx, dy) screen pixels. */
  const panBy = (dx: number, dy: number, rect: DOMRect) => {
    const s = Engine.settings;
    env.prepareDrag();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const p1 = Engine.transformPoint({ x: cx, y: cy }, vs.invCal);
    const p2 = Engine.transformPoint({ x: cx + dx, y: cy + dy }, vs.invCal);
    s.panX += p2.x - p1.x;
    s.panY += p2.y - p1.y;
    if (vs.panRequestRef === null) {
      vs.panRequestRef = requestAnimationFrame(() => {
        callbacks.updateTransform();
        env.magnifier.refreshAfterScroll();
        vs.panRequestRef = null;
      });
    }
  };

  const onPan = (dx: number, dy: number) => {
    if (Engine.settings.isZoomedOut) return false;
    panBy(dx, dy, workspace.getBoundingClientRect());
    onTwoFingerPan();
    return true;
  };

  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey) return true;
    if (Engine.settings.isZoomedOut) return false;
    const rect = workspace.getBoundingClientRect();
    const multiplier = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1;
    panBy(-e.deltaX * multiplier, -e.deltaY * multiplier, rect);
    if (wheelSaveTimeout) clearTimeout(wheelSaveTimeout);
    wheelSaveTimeout = setTimeout(() => {
      Engine.saveSettings();
    }, 300);
    return false;
  };

  const onZoom = (zoomDelta: number, x: number, y: number) => {
    const s = Engine.settings;
    // Extended mode: a pinch zooms this screen only; the projector stays true to size.
    if (!s.showScaleMenu) return Extend.zoomView(zoomDelta, x, y);

    const currentScale = s.patternScale || 100;
    const nextScale = currentScale * zoomDelta;
    const clamped = Math.max(1, Math.min(1000, Math.round(nextScale * 10) / 10));
    if (clamped === s.patternScale) return true;

    if (!s.isCalibrating && !s.isZoomedOut && s.points.length >= 4 && Number.isFinite(x) && Number.isFinite(y)) {
      env.prepareDrag();
      const matPt = Engine.transformPoint({ x, y }, vs.invCal);
      const k = clamped / currentScale;
      s.panX += (1 - k) * (matPt.x - s.width / 2 - s.panX);
      s.panY += (1 - k) * (matPt.y - s.height / 2 - s.panY);
    }

    s.patternScale = clamped;
    Engine.session.isScaleWarningDismissed = false;
    callbacks.updateTransform();
    syncValueToolbars();
    Engine.saveSettings();
    return true;
  };

  /** A tap on the overview (zoomed out): zooms back in on the spot that was tapped. */
  const downZoomedOut = (e: PointerEvent): boolean | undefined => {
    const s = Engine.settings;
    if (!s.isZoomedOut) return undefined;
    const { totalW, totalH } = callbacks.getStitchedDimensions();
    const rect = workspace.getBoundingClientRect();
    // The overview is in the mat's orientation, so a tap's offset from the pattern's centre
    // maps straight to a pan: no rotation or flip to undo.
    const { fitScale, center } = Engine.getZoomedOutView(s, rect, totalW, totalH);
    const px = (e.clientX - rect.left - center.x) / fitScale;
    const py = (e.clientY - rect.top - center.y) / fitScale;
    const unitFactor = s.unit === "in" ? 1 : 2.54;
    const pxToUnits = unitFactor / 96;
    s.panX = -px * pxToUnits * s.savedZoom;
    s.panY = -py * pxToUnits * s.savedZoom;
    s.zoom = s.savedZoom;
    s.isZoomedOut = false;
    callbacks.refreshView();
    return false;
  };

  const destroy = () => {
    if (wheelSaveTimeout) clearTimeout(wheelSaveTimeout);
  };

  return { onPan, onWheel, onZoom, downZoomedOut, destroy };
}
