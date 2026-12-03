/**
 * The loupe on the calibration corners: a magnified circle of the photo round the corner being
 * moved, with arrows to nudge it, and the line from the corner to the loupe.
 */
import { el } from "@/lib/dom";
import type { CalibrateGridElement } from "@/components/calibrate-grid";
import { createLoupeNudgeButtons, createNudgeOpenButton, type NudgeDirection } from "@/components/loupe-nudge";
import { createMagnifierCallout, PEN_NUDGE_SIZE } from "@/lib/magnifier";
import type { Point } from "@/lib/canvas-utils";
import type { Rect } from "@/lib/photo-gl";
import { turnedSize, type Session } from "./session";

export function createCalibrateLoupe(o: {
  s: Session;
  element: HTMLElement;
  photo: HTMLImageElement;
  cleanups: (() => void)[];
  /** Where the photo is on screen, with the zoom. */
  getBox: () => Rect | null;
  /** Where the workspace is on screen. */
  getOrigin: () => { left: number; top: number };
  /** The calibration grid, which knows which corner is picked or dragged. */
  getGrid: () => CalibrateGridElement | null;
  toScreen: (pts: Point[]) => Point[];
  nudge: (direction: NudgeDirection, px: number) => void;
  /** A nudge ended: keep where the corners are. */
  saveCalibration: () => void;
}) {
  const { s, element, photo, cleanups } = o;
  // The photo, decoded once, for the loupe to draw from: drawing from the <img> can decode it
  // again each frame on a slow device.
  let loupeSource: CanvasImageSource = photo;
  let loupeBitmap: ImageBitmap | null = null;

  // Loupe magnifier for inspecting and nudging corners precisely (same 180px pen-nudge loupe as Edit).
  const magSize = PEN_NUDGE_SIZE;
  const magZoom = 4;
  const magCanvas = el("canvas", {
    style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: block;",
  }) as HTMLCanvasElement;
  const magContent = el("div", {
    class: "magnifier-content",
    style: "position: absolute; inset: 0; width: 100%; height: 100%;",
  }, [magCanvas]);
  const crosshair = el("div", { class: "magnifier-crosshair" });
  const magnifier = el("div", {
    class: "magnifier",
    style: "position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 50%; overflow: hidden; pointer-events: none;",
  }, [magContent, crosshair]);

  const { buttons: nudgeButtons, stop: stopNudge } = createLoupeNudgeButtons(o.nudge, o.saveCalibration);

  const loupeContainer = el("div", {
    class: "loupe-container is-pen-nudge",
    style: "display: none;",
  }, [
    magnifier,
    ...nudgeButtons,
  ]);
  element.appendChild(loupeContainer);
  const callout = createMagnifierCallout(element);

  // Where the loupe is, and the spot it shows. It's drawn once a frame however often the corner
  // moves, so dragging keeps up.
  let loupePos: { left: number; top: number } | null = null;
  let loupeSpot: { x: number; y: number } | null = null;
  let loupeFrame = 0;
  let loupeDismissed = false;
  let loupeOpen = false;
  // Gone (another step, or the view closed): the loupe isn't drawn again, as the decoded photo
  // it draws from is closed. The grid can still report a corner as it's taken down.
  let loupeGone = false;
  const nudgeOpener = createNudgeOpenButton(() => {
    loupeOpen = true;
    loupePos = null;
    if (loupeSpot) drawLoupe();
  });
  element.appendChild(nudgeOpener.button);
  cleanups.push(() => {
    loupeGone = true;
    stopNudge();
    if (loupeFrame) cancelAnimationFrame(loupeFrame);
    loupeFrame = 0;
    loupeSource = photo;
    loupeBitmap?.close();
    loupeBitmap = null;
    nudgeOpener.button.remove();
    loupeContainer.remove();
    callout.destroy();
  });

  const hideLoupe = () => {
    if (loupeFrame) cancelAnimationFrame(loupeFrame);
    loupeFrame = 0;
    loupePos = null;
    loupeSpot = null;
    nudgeOpener.hide();
    loupeContainer.classList.remove("is-dragging");
    loupeContainer.style.display = "none";
    callout.hide();
  };
  const dismiss = () => {
    loupeOpen = false;
    hideLoupe();
  };

  /**
   * Moves the loupe only while a corner is dragged, so it stays put under the mouse to click its
   * arrows. Otherwise only when the spot would be under it, or far from it (another corner).
   */
  const loupeNeedsMoving = (x: number, y: number) => {
    if (!loupePos || o.getGrid()?.isDragging()) return true;
    const d = Math.hypot(x - (loupePos.left + magSize / 2), y - (loupePos.top + magSize / 2));
    return d < magSize / 2 + 16 || d > magSize * 1.5;
  };

  const placeLoupeInward = (screenX: number, screenY: number): { left: number; top: number } => {
    const box = o.getBox();
    const vw = window.innerWidth || 1920;
    const vh = window.innerHeight || 1080;
    const margin = 24;
    const gap = 28;
    // Aim toward the center of the quad so each corner's loupe sits predictably inside the grid.
    let sx = screenX < vw / 2 ? 1 : -1;
    let sy = screenY < vh / 2 ? 1 : -1;
    if (box && s.calibration.points.length >= 4) {
      const screenPts = o.toScreen(s.calibration.points);
      const cx = o.getOrigin().left + screenPts.reduce((sum, p) => sum + p.x, 0) / 4;
      const cy = o.getOrigin().top + screenPts.reduce((sum, p) => sum + p.y, 0) / 4;
      if (Math.abs(cx - screenX) > 1) sx = cx >= screenX ? 1 : -1;
      if (Math.abs(cy - screenY) > 1) sy = cy >= screenY ? 1 : -1;
    }
    const rawLeft = screenX + (sx > 0 ? gap : -gap - magSize);
    const rawTop = screenY + (sy > 0 ? gap : -gap - magSize);
    return {
      left: Math.max(margin, Math.min(vw - magSize - margin, rawLeft)),
      top: Math.max(margin, Math.min(vh - magSize - margin, rawTop)),
    };
  };

  const drawLoupe = () => {
    const box = o.getBox();
    loupeFrame = 0;
    if (loupeGone || !loupeSpot || !box) return;
    nudgeOpener.hide();
    loupeContainer.classList.toggle("is-dragging", Boolean(o.getGrid()?.isDragging()));
    const { x: screenX, y: screenY } = loupeSpot;
    if (loupeNeedsMoving(screenX, screenY)) {
      loupePos = placeLoupeInward(screenX, screenY);
      loupeContainer.style.left = `${loupePos.left}px`;
      loupeContainer.style.top = `${loupePos.top}px`;
    }
    loupeContainer.style.display = "block";

    const dpr = window.devicePixelRatio || 1;
    if (magCanvas.width !== magSize * dpr || magCanvas.height !== magSize * dpr) {
      magCanvas.width = magSize * dpr;
      magCanvas.height = magSize * dpr;
    }
    const magCtx = magCanvas.getContext("2d");
    const natW = photo.naturalWidth;
    const natH = photo.naturalHeight;
    if (magCtx && box.w > 0 && box.h > 0 && natW && natH) {
      const cw = magCanvas.width;
      const ch = magCanvas.height;
      magCtx.setTransform(1, 0, 0, 1, 0, 0);
      magCtx.fillStyle = "#ffffff";
      magCtx.fillRect(0, 0, cw, ch);
      // The spot on the photo as imported: undo the turns, a quarter turn at a time.
      let u = (screenX - o.getOrigin().left - box.x) / box.w;
      let v = (screenY - o.getOrigin().top - box.y) / box.h;
      for (let i = 0; i < s.turns; i++) [u, v] = [v, 1 - u];
      const ox = u * natW;
      const oy = v * natH;
      // The part of the photo round the spot, clipped to the photo, turned to match the screen.
      const perScreenPx = turnedSize(s.turns, natW, natH).width / box.w;
      const half = (magSize / magZoom / 2) * perScreenPx;
      const x0 = Math.max(0, ox - half);
      const y0 = Math.max(0, oy - half);
      const x1 = Math.min(natW, ox + half);
      const y1 = Math.min(natH, oy + half);
      if (x1 > x0 && y1 > y0) {
        const k = cw / (2 * half);
        magCtx.translate(cw / 2, ch / 2);
        magCtx.rotate((s.turns * Math.PI) / 2);
        magCtx.drawImage(loupeSource, x0, y0, x1 - x0, y1 - y0, (x0 - ox) * k, (y0 - oy) * k, (x1 - x0) * k, (y1 - y0) * k);
      }
    }
    callout.update(screenX, screenY, loupePos!.left, loupePos!.top, magSize, magZoom);
  };

  const updateLoupe = (screenX: number, screenY: number, active: boolean) => {
    const box = o.getBox();
    if (loupeGone) return;
    const dragging = Boolean(o.getGrid()?.isDragging());
    if (dragging) {
      loupeDismissed = false;
      loupeOpen = false;
    }
    if (
      !active ||
      loupeDismissed ||
      !photo.naturalWidth ||
      !photo.naturalHeight ||
      !box ||
      box.w <= 0 ||
      box.h <= 0 ||
      !Number.isFinite(screenX) ||
      !Number.isFinite(screenY) ||
      screenX <= 0 ||
      screenY <= 0
    ) {
      loupeOpen = false;
      hideLoupe();
      return;
    }
    loupeSpot = { x: screenX, y: screenY };
    if (!dragging && !loupeOpen) {
      if (loupeFrame) cancelAnimationFrame(loupeFrame);
      loupeFrame = 0;
      loupePos = null;
      loupeContainer.classList.remove("is-dragging");
      loupeContainer.style.display = "none";
      callout.hide();
      nudgeOpener.placeAt(loupeSpot);
      return;
    }
    nudgeOpener.hide();
    loupeContainer.classList.toggle("is-dragging", dragging);
    // Shown straight away; after that, once a frame.
    if (!loupePos) drawLoupe();
    else if (!loupeFrame) loupeFrame = requestAnimationFrame(drawLoupe);
  };

  /** Draws the photo once, for the loupe to draw from. */
  const adoptDecodedPhoto = () => {
    if (typeof createImageBitmap !== "function" || loupeBitmap) return;
    createImageBitmap(photo).then((bitmap) => {
      if (loupeGone || !photo.isConnected) {
        bitmap.close();
        return;
      }
      loupeBitmap = bitmap;
      loupeSource = bitmap;
    }).catch(() => {});
  };

  return {
    update: updateLoupe,
    dismiss,
    adoptDecodedPhoto,
    /** The view was zoomed or moved: the loupe goes until a corner is picked again. */
    onViewMoved: () => {
      loupeDismissed = true;
      loupeOpen = false;
      hideLoupe();
    },
    clearDismissed: () => {
      loupeDismissed = false;
    },
  };
}
