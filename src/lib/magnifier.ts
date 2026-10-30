export interface MagnifierPositionOptions {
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
