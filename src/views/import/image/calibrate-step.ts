/**
 * The Calibrate step's workspace: the photo with the four corners of the grid on it, zoomed and
 * moved with the view, and the loupe that magnifies the corner being moved.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderCalibrateGrid, type CalibrateGridElement } from "@/components/calibrate-grid";
import { nudgeCalibrationPoints } from "@/components/movement-pad";
import type { NudgeDirection } from "@/components/loupe-nudge";
import type { Point, ScreenLine } from "@/lib/canvas-utils";
import type { Rect } from "@/lib/photo-gl";
import * as Engine from "@/views/project/engine";
import { inView, saveStored, setDefaultCalibration, turnedSize } from "./session";
import { createCalibrateLoupe } from "./calibrate-loupe";
import type { StepEnv } from "./step-env";

export function renderCalibrateStep(env: StepEnv) {
  const { s, element, body, gl, cleanups, setUpZoom, getFitBox } = env;
  // The grid's own settings: corners in its pixels, size and unit of the rectangle.
  const gridSettings: Engine.CalibrateSettings & { isCalibrating: boolean } = {
    points: [],
    width: s.calibration.width,
    height: s.calibration.height,
    unit: s.calibration.unit,
    calibrationMode: "custom_grid",
    handleUnitsX: 0,
    handleUnitsY: 0,
    isCalibrating: true,
  };
  // The photo, decoded for the GPU and the loupe; it's drawn in the canvas.
  const photo = el("img", {
    class: "image-import-photo",
    alt: "",
    draggable: "false",
    decoding: "async",
    src: s.imageUrl,
  }) as HTMLImageElement;
  // Where the photo sits zoomed out (fitBox), and where it is on screen with the zoom (box).
  let fitBox: Rect | null = null;
  let box: Rect | null = null;
  // The grid's lines, from the grid, drawn over the photo.
  let gridLines: ScreenLine[] = [];
  const cropMaskPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  cropMaskPath.setAttribute("fill", "rgba(0, 0, 0, 0.45)");
  cropMaskPath.setAttribute("fill-rule", "evenodd");
  const cropMask = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  cropMask.setAttribute("class", "image-import-crop-mask");
  cropMask.setAttribute("aria-hidden", "true");
  cropMask.setAttribute("style", "position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 5; display: none;");
  cropMask.appendChild(cropMaskPath);

  const updateCropMask = () => {
    if (!s.enhance.cropToGrid || gridSettings.points.length < 4) {
      cropMask.style.display = "none";
      return;
    }
    const [p0, p1, p2, p3] = gridSettings.points;
    cropMaskPath.setAttribute(
      "d",
      `M-10000,-10000 H20000 V20000 H-10000 Z M${p0.x},${p0.y} L${p1.x},${p1.y} L${p2.x},${p2.y} L${p3.x},${p3.y} Z`,
    );
    cropMask.style.display = "block";
  };

  const draw = () => {
    updateCropMask();
    if (gl && box) {
      const ppi = gl.photoSize && gridSettings.width > 0
        ? Math.max(gl.photoSize.width, gl.photoSize.height) / Math.max(gridSettings.width, gridSettings.height || 1)
        : 150;
      const lines = element.classList.contains("is-inspecting-thicken") ? [] : gridLines;
      gl.drawPhoto(box, s.turns, lines, s.enhance, ppi);
    }
  };
  // Where the workspace is on screen, kept from the last layout so the loupe needn't measure.
  let origin = { left: 0, top: 0 };
  let grid: CalibrateGridElement | null = null;

  /** Keeps the session's corners and size in step with the grid's (saved when a change ends). */
  const syncCalibration = () => {
    if (!box || gridSettings.points.length < 4) return;
    s.calibration = {
      points: toPhoto(gridSettings.points.slice(0, 4)),
      width: gridSettings.width,
      height: gridSettings.height,
      unit: gridSettings.unit,
    };
    s.needsDefault = false;
  };
  const saveCalibration = () => {
    syncCalibration();
    saveStored(s);
  };

  const nudge = (direction: NudgeDirection, px: number) => {
    const indices = grid?.getFocusIndices() ?? [0];
    nudgeCalibrationPoints(gridSettings, indices.length ? indices : [0], direction, px);
    syncCalibration();
    grid?.updateUI();
  };
  const loupe = createCalibrateLoupe({
    s,
    element,
    photo,
    cleanups,
    getBox: () => box,
    getOrigin: () => origin,
    getGrid: () => grid,
    toScreen: (pts) => toScreen(pts),
    nudge,
    saveCalibration,
  });

  const toScreen = (pts: Point[]) => pts.map((p) => ({ x: box!.x + p.x * box!.w, y: box!.y + p.y * box!.h }));
  const toPhoto = (pts: Point[]) => pts.map((p) => ({ x: (p.x - box!.x) / box!.w, y: (p.y - box!.y) / box!.h }));

  /** Places the photo and its corners for the space there is. */
  const layout = () => {
    if (!s.natural) return;
    if (s.needsDefault) setDefaultCalibration(s, s.natural);
    const r = body.getBoundingClientRect();
    origin = { left: r.left, top: r.top };
    fitBox = getFitBox(s.natural);
    gl?.resize(r.width, r.height);
    Object.assign(gridSettings, {
      width: s.calibration.width,
      height: s.calibration.height,
      unit: s.calibration.unit,
    });
    updateTransform();
  };

  // Zoomed in to see the photo better: the photo, the corners and the loupe move together. Only
  // the corners and edges move the grid, so a drag anywhere else moves the view.
  const wsState = { ...s.calibrateView, isPanning: false };
  let lastView = { zoomScale: wsState.zoomScale, panX: wsState.panX, panY: wsState.panY };
  const updateTransform = () => {
    const viewMoved =
      !!wsState.isPanning ||
      wsState.zoomScale !== lastView.zoomScale ||
      wsState.panX !== lastView.panX ||
      wsState.panY !== lastView.panY;
    lastView = { zoomScale: wsState.zoomScale, panX: wsState.panX, panY: wsState.panY };
    s.calibrateView = { zoomScale: wsState.zoomScale, panX: wsState.panX, panY: wsState.panY };
    element.classList.toggle("is-panning", !!wsState.isPanning);
    if (viewMoved) loupe.onViewMoved();
    if (!fitBox) return;
    box = inView(fitBox, wsState);
    gridSettings.points = toScreen(s.calibration.points);
    // Draws the photo and the grid's lines too (see onGridLines).
    grid?.updateUI();
  };
  setUpZoom(wsState, updateTransform, {
    // The size boxes and the loupe's buttons are pressed, not dragged.
    onPointerDown: (e: PointerEvent) => !(e.target as Element | null)?.closest?.(".calibrate-stepper, button, input"),
  });

  grid = renderCalibrateGrid(gridSettings, {
    theme: "light",
    onUpdate: syncCalibration,
    onSave: saveCalibration,
    onDragHandle: loupe.update,
    onResetPoints: () => {
      if (!s.natural || !box) return;
      setDefaultCalibration(s, s.natural);
      gridSettings.points = toScreen(s.calibration.points);
    },
    isLoaded: () => !!box,
    onGridLines: (lines) => {
      gridLines = lines;
      draw();
    },
    content: gl ? [gl.canvas] : [],
    moveWholeGrid: false,
    cornerColor: "#7341a8",
  });
  grid.classList.add("image-import-grid");
  grid.addEventListener("pointerdown", loupe.clearDismissed, true);
  grid.addEventListener("keydown", loupe.clearDismissed, true);
  body.append(grid, cropMask, photo);

  const onLoad = () => {
    s.natural = turnedSize(s.turns, photo.naturalWidth, photo.naturalHeight);
    if (gl && !gl.photoSize) gl.setPhoto(photo);
    layout();
    loupe.adoptDecodedPhoto();
  };
  if (photo.complete && photo.naturalWidth) onLoad();
  else photo.addEventListener("load", onLoad, { once: true });

  const ro = new ResizeObserver(() => layout());
  ro.observe(body);
  cleanups.push(() => ro.disconnect());
  // Nothing can draw the photo: say so, not a blank page.
  if (!gl) body.appendChild(el("p", { class: "image-import-error" }, [t("ImageImport.noWebgl")]));

  return { redraw: draw, dismissLoupe: loupe.dismiss };
}
