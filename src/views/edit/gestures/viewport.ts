/** Moving round the canvas: the wheel, and two fingers. */
import * as Engine from "@/views/edit/engine";

const clampZoom = (zoom: number) => Math.max(0.1, Math.min(zoom, 10));

const getPinchCenter = (p1: PointerEvent, p2: PointerEvent) => ({
  x: (p1.clientX + p2.clientX) / 2,
  y: (p1.clientY + p2.clientY) / 2
});
const getPinchDist = (p1: PointerEvent, p2: PointerEvent) =>
  Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);

/** Zooms to `zoom`, keeping what was under `from` (on screen) under `to`, starting from `start`. */
function zoomAbout(
  wrapper: HTMLElement,
  zoom: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  start: { zoom: number; panX: number; panY: number },
) {
  const rect = wrapper.getBoundingClientRect();
  const fromX = from.x - rect.left - rect.width / 2;
  const fromY = from.y - rect.top - rect.height / 2;
  const toX = to.x - rect.left - rect.width / 2;
  const toY = to.y - rect.top - rect.height / 2;
  const newZoom = clampZoom(zoom);
  const ratio = newZoom / start.zoom;
  const panX = toX - (fromX - start.panX) * ratio;
  const panY = toY - (fromY - start.panY) * ratio;
  Engine.settings.zoom = newZoom;
  Engine.settings.panX = panX;
  Engine.settings.panY = panY;
}

/** Two fingers have landed: returns what zooms and pans with them as they move. */
export function startPinch(wrapper: HTMLElement, p1: PointerEvent, p2: PointerEvent) {
  const startDist = getPinchDist(p1, p2);
  const startCenter = getPinchCenter(p1, p2);
  const start = { zoom: Engine.settings.zoom, panX: Engine.settings.panX, panY: Engine.settings.panY };
  return (q1: PointerEvent, q2: PointerEvent) => {
    zoomAbout(wrapper, start.zoom * (getPinchDist(q1, q2) / startDist), startCenter, getPinchCenter(q1, q2), start);
  };
}

/** The wheel scrolls; with Ctrl (a trackpad's pinch), it zooms about the pointer. */
export function scrollOrZoom(wrapper: HTMLElement, e: WheelEvent) {
  if (e.ctrlKey) {
    const at = { x: e.clientX, y: e.clientY };
    const { zoom, panX, panY } = Engine.settings;
    zoomAbout(wrapper, zoom * Math.pow(1.01, -e.deltaY), at, at, { zoom, panX, panY });
  } else {
    Engine.settings.panX -= e.deltaX;
    Engine.settings.panY -= e.deltaY;
  }
}
