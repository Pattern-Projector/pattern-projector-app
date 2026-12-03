import "@/lib/magnifier.css";

/**
 * The two kinds of magnifier.
 * - "lens": sits right over the pointer, centred on it, and hides the pointer, so you look
 *   through it. No crosshair or callout. The project view's magnify tool.
 * - "loupe": sits beside the pointer so it doesn't cover the spot, with a crosshair and a
 *   callout to the spot. For placing something precisely: guidelines, moving points, tracing.
 */
export type MagnifierKind = "lens" | "loupe";

/** How big the loupe is on screen with a mouse. Small, so it stays out of the way. */
const LOUPE_SIZE = 100;
/** How big the loupe is on a touch screen: big enough to see round a finger. */
const TOUCH_LOUPE_SIZE = 240;
/** The Pen's loupe while a finger or stylus is down: smaller, to leave the next spot in sight. */
const PEN_TOUCH_LOUPE_SIZE = 140;
/** The Pen's loupe with arrows round it. Also in components/loupe-nudge/index.css. */
export const PEN_NUDGE_SIZE = 180;
/** The project view's magnify tool on a touch screen, where it's a loupe: for looking, so bigger. */
export const TOUCH_MAGNIFY_SIZE = 360;

/** A loupe size that still fits on a small screen. */
export function fitLoupeSize(size: number): number {
  const screen = Math.min(window.innerWidth || size, window.innerHeight || size);
  return Math.max(LOUPE_SIZE, Math.min(size, screen - 48));
}

/** How big the loupe is for this pointer. */
export function loupeSize(pointerType?: string, forPen = false): number {
  if (pointerType !== "touch" && pointerType !== "pen") return LOUPE_SIZE;
  return fitLoupeSize(forPen ? PEN_TOUCH_LOUPE_SIZE : TOUCH_LOUPE_SIZE);
}

/** Where a lens of this size goes so its middle is on the pointer. */
export function getLensPosition(cursorX: number, cursorY: number, size: number): { left: number; top: number } {
  return { left: cursorX - size / 2, top: cursorY - size / 2 };
}

interface MagnifierPositionOptions {
  cursorX: number;
  cursorY: number;
  magWidth: number;
  magHeight: number;
  viewportWidth?: number;
  viewportHeight?: number;
  margin?: number;
  gap?: number;
}

/**
 * Calculates a viewport-clamped position for a magnifier/loupe
 * that guarantees the magnifier does NOT cover the cursor.
 */
export function getMagnifierPosition(options: MagnifierPositionOptions): { left: number; top: number } {
  const {
    cursorX,
    cursorY,
    magWidth,
    magHeight,
    viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1920,
    viewportHeight = typeof window !== "undefined" ? window.innerHeight : 1080,
    margin = 12,
    gap = 20,
  } = options;

  const minLeft = margin;
  const maxLeft = Math.max(margin, viewportWidth - magWidth - margin);
  const minTop = margin;
  const maxTop = Math.max(margin, viewportHeight - magHeight - margin);

  // 1. Try placing above cursor
  const topAbove = cursorY - magHeight - gap;
  if (topAbove >= minTop) {
    const left = Math.max(minLeft, Math.min(maxLeft, cursorX - magWidth / 2));
    return { left, top: topAbove };
  }

  // 2. Try placing below cursor
  const topBelow = cursorY + gap;
  if (topBelow <= maxTop) {
    const left = Math.max(minLeft, Math.min(maxLeft, cursorX - magWidth / 2));
    return { left, top: topBelow };
  }

  // 3. Try placing to the right of cursor
  const leftRight = cursorX + gap;
  if (leftRight <= maxLeft) {
    const top = Math.max(minTop, Math.min(maxTop, cursorY - magHeight / 2));
    return { left: leftRight, top };
  }

  // 4. Try placing to the left of cursor
  const leftLeft = cursorX - magWidth - gap;
  if (leftLeft >= minLeft) {
    const top = Math.max(minTop, Math.min(maxTop, cursorY - magHeight / 2));
    return { left: leftLeft, top };
  }

  // 5. Fallback for constrained viewports:
  // Place in the quadrant furthest away from the cursor
  const left = cursorX < viewportWidth / 2 ? maxLeft : minLeft;
  const top = cursorY < viewportHeight / 2 ? maxTop : minTop;
  return { left, top };
}

interface LoupeTrailOptions {
  /** The pointer's type, from the pointer event. Left out, a coarse pointer counts as touch. */
  pointerType?: string;
  /** Where the pointer is, when that isn't the spot being magnified (a corner grabbed off-centre). */
  pointer?: { x: number; y: number };
  viewportWidth?: number;
  viewportHeight?: number;
  margin?: number;
  /** Space between the cursor and the loupe's edge. */
  gap?: number;
  /** Magnification factor: when set (and no separate `pointer`), places the loupe so its edge touches the sample circle. */
  zoom?: number;
}

// The loupe starts above the pointer.
const TRAIL_START_ANGLE = -Math.PI / 2;
// How far the pointer moves before the loupe turns to follow, so a shaky hand doesn't spin it.
const TRAIL_STEP = 4;
// How much of the way round it turns at each step: smooth, without lagging far behind. Faster
// when it's ahead of the pointer (you've turned round), to get out of the way.
const TRAIL_EASE = 0.25;
const TRAIL_EASE_AHEAD = 0.5;
// Room for the cursor round its hot spot: an arrow reaches down and right, a crosshair or hand
// spreads round it. The loupe keeps clear of all of it.
const CURSOR_BOX = { left: 12, top: 12, right: 18, bottom: 26 };
// The screen draws the cursor a frame or two before the page catches up, so when the pointer
// heads towards the loupe, the loupe stands this many steps' worth further off.
const LEAD_STEPS = 2;
const MAX_LEAD = 60;

type Box = { left: number; top: number; right: number; bottom: number };

const cursorBox = (x: number, y: number): Box => ({
  left: x - CURSOR_BOX.left,
  top: y - CURSOR_BOX.top,
  right: x + CURSOR_BOX.right,
  bottom: y + CURSOR_BOX.bottom,
});

const distanceToBox = (x: number, y: number, b: Box) =>
  Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));

/**
 * Keeps the loupe trailing behind the pointer, on the side it's coming from, so it's never where
 * you're heading. It swings round the pointer when you change direction, and round the edge of
 * the screen when there's no room behind. It never covers the cursor. With touch or a pen it
 * stays above the point instead, because the hand covers what's below and behind.
 */
export function createLoupeTrail() {
  let angle = TRAIL_START_ANGLE;
  let anchor: { x: number; y: number } | null = null;
  let last: { x: number; y: number } | null = null;

  return {
    place(cursorX: number, cursorY: number, size: number, options: LoupeTrailOptions = {}): { left: number; top: number } {
      const {
        pointerType,
        pointer,
        viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1920,
        viewportHeight = typeof window !== "undefined" ? window.innerHeight : 1080,
        margin = 12,
        gap = 16,
        zoom,
      } = options;
      const half = size / 2;
      const touchGap = zoom !== undefined ? Math.max(8, half / Math.max(1, zoom)) : gap;
      const handInTheWay = pointerType
        ? pointerType === "touch" || pointerType === "pen"
        : typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
      if (handInTheWay) {
        return getMagnifierPosition({ cursorX, cursorY, magWidth: size, magHeight: size, viewportWidth, viewportHeight, margin, gap: touchGap });
      }

      if (!anchor) anchor = { x: cursorX, y: cursorY };
      const dx = cursorX - anchor.x;
      const dy = cursorY - anchor.y;
      if (Math.hypot(dx, dy) >= TRAIL_STEP) {
        // Behind the pointer: the opposite way to where it's going, turning the short way round.
        const target = Math.atan2(-dy, -dx);
        const turn = Math.atan2(Math.sin(target - angle), Math.cos(target - angle));
        angle += turn * (Math.abs(turn) > Math.PI / 2 ? TRAIL_EASE_AHEAD : TRAIL_EASE);
        anchor = { x: cursorX, y: cursorY };
      }
      const step = last ? { x: cursorX - last.x, y: cursorY - last.y } : { x: 0, y: 0 };
      last = { x: cursorX, y: cursorY };

      // Keep clear of the cursor, and of the spot being magnified if the pointer is elsewhere.
      const here = cursorBox(cursorX, cursorY);
      const clear = pointer
        ? (({ left, top, right, bottom }) => ({
            left: Math.min(here.left, left),
            top: Math.min(here.top, top),
            right: Math.max(here.right, right),
            bottom: Math.max(here.bottom, bottom),
          }))(cursorBox(pointer.x, pointer.y))
        : here;

      // The loupe's middle in direction `a`: touching the sample circle when `zoom` is given, or clear of the cursor.
      const spot = (a: number) => {
        const ux = Math.cos(a);
        const uy = Math.sin(a);
        if (zoom !== undefined && !pointer) {
          const reach = half + Math.max(8, half / Math.max(1, zoom));
          return { x: cursorX + reach * ux, y: cursorY + reach * uy };
        }
        const lead = Math.min(MAX_LEAD, Math.max(0, step.x * ux + step.y * uy) * LEAD_STEPS);
        let reach = half;
        while (distanceToBox(cursorX + reach * ux, cursorY + reach * uy, clear) < half + gap + lead) reach += 2;
        return { x: cursorX + reach * ux, y: cursorY + reach * uy };
      };
      const fits = (c: { x: number; y: number }) =>
        c.x - half >= margin && c.x + half <= viewportWidth - margin && c.y - half >= margin && c.y + half <= viewportHeight - margin;

      // Behind if there's room; otherwise the nearest way round that's on the screen.
      for (let k = 0; k <= 36; k++) {
        for (const a of k === 0 ? [angle] : [angle + (k * Math.PI) / 36, angle - (k * Math.PI) / 36]) {
          const c = spot(a);
          if (fits(c)) {
            angle = a;
            return { left: c.x - half, top: c.y - half };
          }
        }
      }
      // A screen too small to fit it anywhere clear.
      return getMagnifierPosition({ cursorX, cursorY, magWidth: size, magHeight: size, viewportWidth, viewportHeight, margin, gap });
    },
    /** Starts again above the pointer, for the next time the loupe shows. */
    reset() {
      angle = TRAIL_START_ANGLE;
      anchor = null;
      last = null;
    },
  };
}

interface CalloutConeGeometry {
  r1: number;
  r2: number;
  p1Small: { x: number; y: number };
  p1Large: { x: number; y: number };
  p2Small: { x: number; y: number };
  p2Large: { x: number; y: number };
}

/**
 * Calculates the external tangent points connecting the target sample circle around the cursor (r1)
 * to the larger floating magnifier preview circle (r2).
 */
export function computeCalloutTangents(
  c1: { x: number; y: number },
  r1: number,
  c2: { x: number; y: number },
  r2: number,
): CalloutConeGeometry | null {
  const dx = c2.x - c1.x;
  const dy = c2.y - c1.y;
  const d = Math.hypot(dx, dy);
  if (d <= Math.abs(r2 - r1) || d === 0) return null;

  const theta = Math.atan2(dy, dx);
  const sinBeta = Math.max(-1, Math.min(1, (r2 - r1) / d));
  const beta = Math.asin(sinBeta);
  const a1 = theta + Math.PI / 2 - beta;
  const a2 = theta - Math.PI / 2 + beta;

  return {
    r1,
    r2,
    p1Small: { x: c1.x + r1 * Math.cos(a1), y: c1.y + r1 * Math.sin(a1) },
    p1Large: { x: c2.x + r2 * Math.cos(a1), y: c2.y + r2 * Math.sin(a1) },
    p2Small: { x: c1.x + r1 * Math.cos(a2), y: c1.y + r1 * Math.sin(a2) },
    p2Large: { x: c2.x + r2 * Math.cos(a2), y: c2.y + r2 * Math.sin(a2) },
  };
}

export interface MagnifierCallout {
  element: SVGSVGElement;
  /** Where the loupe goes: trailing behind the pointer (see createLoupeTrail). */
  place: (cursorX: number, cursorY: number, size: number, options?: LoupeTrailOptions) => { left: number; top: number };
  update: (cursorX: number, cursorY: number, magLeft: number, magTop: number, magSize: number, zoom: number) => void;
  show: () => void;
  hide: () => void;
  destroy: () => void;
}

/**
 * Creates the SVG callout spotlight overlay: a small circle around the cursor corresponding
 * to the exact area magnified, connected by beam/cone lines to the floating magnifier lens.
 */
export function createMagnifierCallout(container: HTMLElement = document.body): MagnifierCallout {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
  svg.setAttribute("class", "magnifier-callout");
  svg.setAttribute("aria-hidden", "true");
  svg.style.display = "none";

  const cone = document.createElementNS(NS, "polygon") as SVGPolygonElement;
  cone.setAttribute("class", "magnifier-cone");

  const line1 = document.createElementNS(NS, "line") as SVGLineElement;
  line1.setAttribute("class", "magnifier-beam-line");

  const line2 = document.createElementNS(NS, "line") as SVGLineElement;
  line2.setAttribute("class", "magnifier-beam-line");

  const reticle = document.createElementNS(NS, "circle") as SVGCircleElement;
  reticle.setAttribute("class", "magnifier-reticle");

  svg.append(cone, line1, line2, reticle);
  container.appendChild(svg);

  const trail = createLoupeTrail();

  return {
    element: svg,
    place: trail.place,
    update: (cursorX, cursorY, magLeft, magTop, magSize, zoom) => {
      const magRadius = magSize / 2;
      const magCenterX = magLeft + magRadius;
      const magCenterY = magTop + magRadius;
      const sampleRadius = Math.max(8, magRadius / Math.max(1, zoom));

      reticle.setAttribute("cx", String(cursorX));
      reticle.setAttribute("cy", String(cursorY));
      reticle.setAttribute("r", String(sampleRadius));

      const tangents = computeCalloutTangents(
        { x: cursorX, y: cursorY },
        sampleRadius,
        { x: magCenterX, y: magCenterY },
        magRadius,
      );

      if (tangents) {
        const { p1Small, p1Large, p2Small, p2Large } = tangents;
        cone.setAttribute(
          "points",
          `${p1Small.x},${p1Small.y} ${p1Large.x},${p1Large.y} ${p2Large.x},${p2Large.y} ${p2Small.x},${p2Small.y}`,
        );
        line1.setAttribute("x1", String(p1Small.x));
        line1.setAttribute("y1", String(p1Small.y));
        line1.setAttribute("x2", String(p1Large.x));
        line1.setAttribute("y2", String(p1Large.y));

        line2.setAttribute("x1", String(p2Small.x));
        line2.setAttribute("y1", String(p2Small.y));
        line2.setAttribute("x2", String(p2Large.x));
        line2.setAttribute("y2", String(p2Large.y));

        cone.style.display = "";
        line1.style.display = "";
        line2.style.display = "";
      } else {
        cone.style.display = "none";
        line1.style.display = "none";
        line2.style.display = "none";
      }

      if (svg.style.display !== "block") svg.style.display = "block";
      // Only when it changes: it's called every frame while dragging.
      if (!document.body.classList.contains("magnifier-active")) document.body.classList.add("magnifier-active");
    },
    show: () => {
      svg.style.display = "block";
      document.body.classList.add("magnifier-active");
    },
    hide: () => {
      trail.reset();
      svg.style.display = "none";
      document.body.classList.remove("magnifier-active");
    },
    destroy: () => {
      document.body.classList.remove("magnifier-active");
      if (svg.parentElement) {
        svg.parentElement.removeChild(svg);
      }
    },
  };
}

/**
 * Draws the spot at (clientX, clientY) on `source`, `zoom` times bigger, into `target`: a loupe
 * `size` CSS pixels across. Past the edge of the source is white.
 */
export function drawMagnified(
  source: HTMLCanvasElement,
  target: HTMLCanvasElement,
  size: number,
  clientX: number,
  clientY: number,
  zoom: number,
) {
  const dpr = window.devicePixelRatio || 1;
  if (target.width !== size * dpr || target.height !== size * dpr) {
    target.width = size * dpr;
    target.height = size * dpr;
  }
  const ctx = target.getContext("2d");
  if (!ctx || source.width <= 0 || source.height <= 0) return;
  ctx.save();
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, target.width, target.height);

  const rect = source.getBoundingClientRect();
  const scaleX = source.width / rect.width;
  const scaleY = source.height / rect.height;
  const srcW = (size / zoom) * scaleX;
  const srcH = (size / zoom) * scaleY;
  let sx = (clientX - rect.left) * scaleX - srcW / 2;
  let sy = (clientY - rect.top) * scaleY - srcH / 2;
  let sw = srcW;
  let sh = srcH;
  let dx = 0;
  let dy = 0;
  let dw = target.width;
  let dh = target.height;

  // Only the part that's on the source: the rest stays white.
  if (sx < 0) {
    const diff = -sx;
    dx += (diff / sw) * dw;
    dw -= (diff / sw) * dw;
    sw -= diff;
    sx = 0;
  }
  if (sy < 0) {
    const diff = -sy;
    dy += (diff / sh) * dh;
    dh -= (diff / sh) * dh;
    sh -= diff;
    sy = 0;
  }
  if (sx + sw > source.width) {
    const diff = (sx + sw) - source.width;
    dw -= (diff / sw) * dw;
    sw -= diff;
  }
  if (sy + sh > source.height) {
    const diff = (sy + sh) - source.height;
    dh -= (diff / sh) * dh;
    sh -= diff;
  }
  if (sw > 0 && sh > 0 && dw > 0 && dh > 0) {
    ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
  }
  ctx.restore();
}
