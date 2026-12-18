/** The points in an alteration's saved settings: anything in them with an x and a y, however deep. */
export interface XY {
  x: number;
  y: number;
}

const isPoint = (value: object): value is XY => "x" in value && "y" in value && typeof value.x === "number" && typeof value.y === "number";

/** A copy of saved settings with every point in them put through `to`. */
export function withPoints(value: unknown, to: (p: XY) => XY): unknown {
  if (Array.isArray(value)) return value.map((v) => withPoints(v, to));
  if (!value || typeof value !== "object") return value;
  const copy = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withPoints(v, to)]));
  return isPoint(copy) ? { ...copy, ...to({ x: copy.x, y: copy.y }) } : copy;
}

export function hasPoints(value: unknown): boolean {
  return !!value && typeof value === "object" && (isPoint(value) || Object.values(value).some(hasPoints));
}
