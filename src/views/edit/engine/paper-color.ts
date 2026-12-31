/** A colour as light as paper: white or nearly, and not see-through. */
export function isPaperColor(color: paper.Color | null | undefined): boolean {
  if (!color || (color.alpha ?? 1) < 0.95) return false;
  const c = color.convert("rgb") as paper.Color;
  return Math.min(c.red, c.green, c.blue) >= 0.9;
}
