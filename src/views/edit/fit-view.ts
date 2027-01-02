/**
 * Fitting the edit view's canvas to the pattern: zoom and pan so it's in view, clear of the rail,
 * the top toolbar and the drawer.
 */
import * as Engine from "@/views/edit/engine";
import type { createEditCanvas } from "@/views/edit/canvas";

export function createFitToScreen(o: {
  canvas: ReturnType<typeof createEditCanvas>;
  strip: HTMLElement;
  drawerSlot: HTMLElement;
  /** Ends the drawer's opening or closing, so it's measured as it'll be. */
  settleDrawer: () => void;
}) {
  const { canvas, strip, drawerSlot } = o;
  const railInset = () => {
    const rail = document.querySelector(".app-rail");
    const ws = canvas.workspace.getBoundingClientRect();
    if (!rail) return 0;
    const r = rail.getBoundingClientRect();
    return r.right > ws.left && r.left <= ws.left + 24 ? r.right - ws.left : 0;
  };

  /** The whole pattern and the fabrics beside it in view, or just `target`. With `keepZoom`, it's only moved to the middle, and zoomed out if it's too big. */
  return (target?: paper.Rectangle, { keepZoom = false } = {}) => {
    const ws = canvas.workspace;
    const vw = ws.clientWidth || 800;
    const vh = ws.clientHeight || 600;
    // The pattern and the fabrics beside it.
    let bounds: paper.Rectangle | null = target?.clone() ?? null;
    if (!target) for (const { rect } of Engine.fabricPages()) bounds = bounds ? bounds.unite(rect) : rect.clone();
    if (!target) Engine.paperScope?.project?.layers.forEach((layer) => {
      if (layer.name === "Background" || !layer.visible) return;
      const lb = Engine.getLayerContentBounds(layer);
      if (lb && lb.width > 0 && lb.height > 0) bounds = bounds ? bounds.unite(lb) : lb.clone();
    });
    if ((!bounds || bounds.width <= 0 || bounds.height <= 0) && Engine.settings.svgBounds) {
      const sb = Engine.settings.svgBounds;
      if (sb.width > 0 && sb.height > 0) {
        bounds = new Engine.paperScope!.Rectangle(sb.x, sb.y, sb.width, sb.height);
      }
    }
    const b = bounds as paper.Rectangle | null;
    // Clear of the rail, the top toolbar and the drawer.
    const insetLeft = railInset();
    let insetTop = strip.getBoundingClientRect().height || 0;
    o.settleDrawer();
    const drawer = (drawerSlot.firstElementChild ?? drawerSlot).getBoundingClientRect();
    let insetRight = drawerSlot.getBoundingClientRect().width;
    // On a phone, or with the drawer closed, there's more room under it than beside it.
    const below = drawer.bottom - ws.getBoundingClientRect().top;
    const room = (w: number, h: number) => Math.max(0, w) * Math.max(0, h);
    if (room(vw - insetLeft, vh - below) > room(vw - insetLeft - insetRight, vh - insetTop)) {
      insetRight = 0;
      insetTop = below;
    }
    const availW = Math.max(100, vw - insetLeft - insetRight);
    const availH = Math.max(100, vh - insetTop);
    const targetW = b ? Math.max(100, b.width) : 100;
    const targetH = b ? Math.max(100, b.height) : 100;
    const cx = b ? b.center.x : 0;
    const cy = b ? b.center.y : 0;
    const s = Engine.settings;
    const zoom = Math.max(0.02, Math.min((availW * 0.9) / targetW, (availH * 0.9) / targetH, keepZoom ? s.zoom : 2));
    s.zoom = Math.round(zoom * 1000) / 1000;
    // The canvas centre, shifted to the middle of the space left.
    const offsetX = (insetLeft - insetRight) / 2;
    const offsetY = insetTop / 2;
    s.panX = -cx * s.zoom + offsetX;
    s.panY = -cy * s.zoom + offsetY;
    Engine.saveSettings();
    canvas.updateTransform();
    canvas.renderDrawings();
  };
}
