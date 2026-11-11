/**
 * The two kinds of magnifier.
 * - "lens": sits right over the pointer, centred on it, and hides the pointer, so you look
 *   through it. No crosshair or callout. The project view's magnify tool.
 * - "loupe": sits beside the pointer so it doesn't cover the spot, with a crosshair and a
 *   callout to the spot. For placing something precisely: guidelines, moving points, tracing.
 */
export type MagnifierKind = "lens" | "loupe";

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

  return {
    element: svg,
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

      svg.style.display = "block";
      document.body.classList.add("magnifier-active");
    },
    show: () => {
      svg.style.display = "block";
      document.body.classList.add("magnifier-active");
    },
    hide: () => {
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
