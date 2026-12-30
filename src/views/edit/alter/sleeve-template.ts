/** The sleeve shown to drag onto a piece, for the bicep adjustment and fitting the sleeve cap: its marks (cap, each underarm and hem) and the shape they make. */
import * as Engine from "@/views/edit/engine";
import type { BicepMark, BicepMarks } from "./bicep-plan";
import { templateBox } from "./utils";

export const MARK_ORDER: BicepMark[] = ["cap", "left", "right", "hem"];

/** How tall the cap mark's name above the template is, in screen pixels. */
export const CAP_NAME = 18;

/** The template at true size, in inches from its cap, cap up: a 5½ in cap, a 13 in bicep, 23 in long. */
const TEMPLATE: Record<BicepMark, [number, number]> = { cap: [0, 0], left: [-6.5, 5.5], right: [6.5, 5.5], hem: [0, 23] };
const TEMPLATE_SIZE = { width: 13, height: 23 };
/** The template in the middle of the clear part of the screen, at true size or as big as fits. */
export function placedSleeve(): BicepMarks {
  const scope = Engine.paperScope!;
  const box = templateBox(TEMPLATE_SIZE.width * 96, TEMPLATE_SIZE.height * 96);
  const per = box.height / TEMPLATE_SIZE.height;
  const at = ([x, y]: [number, number]) => new scope.Point(box.center.x + x * per, box.top + y * per);
  return { cap: at(TEMPLATE.cap), left: at(TEMPLATE.left), right: at(TEMPLATE.right), hem: at(TEMPLATE.hem) };
}

/**
 * The template's cap, in inches from its top, left half (the right is its mirror): out of the
 * underarm it scoops in (concave), then curves over the top (convex), as a real sleeve cap does.
 * Each point with its handles, as offsets from it.
 */
const CAP_CURVE: { at: [number, number]; in: [number, number]; out: [number, number] }[] = [
  { at: [-6.5, 5.5], in: [0, 0], out: [1.6, -0.35] },
  { at: [-3.9, 3.3], in: [-0.75, 1.0], out: [0.75, -1.0] },
  { at: [0, 0], in: [-2.3, 0], out: [2.3, 0] },
];

/**
 * The sleeve the marks make: the cap from underarm to underarm (CAP_CURVE, stretched to fit the
 * marks), the sides narrowing a little to the hem.
 */
export function sleeveShape(m: BicepMarks): paper.Path | null {
  const scope = Engine.paperScope!;
  const axis = m.hem.subtract(m.cap);
  if (axis.length < 1) return null;
  const down = axis.normalize();
  const across = m.left.subtract(m.right);
  const half = across.length / 2;
  if (half < 1) return null;
  let toLeft = new scope.Point(-down.y, down.x);
  if (toLeft.dot(across) < 0) toLeft = toLeft.multiply(-1);
  const capHeight = Math.max(m.left.add(m.right).divide(2).subtract(m.cap).dot(down), 1);
  // Inches on the template to the pattern: across (left is less than nought) and down from the cap.
  const vec = ([x, y]: [number, number]) => toLeft.multiply((-x / 6.5) * half).add(down.multiply((y / 5.5) * capHeight));
  const left = CAP_CURVE.map((c) => new scope.Segment(m.cap.add(vec(c.at)), vec(c.in), vec(c.out)));
  const mirror = ([x, y]: [number, number]): [number, number] => [-x, y];
  const right = [...CAP_CURVE].reverse().slice(1).map((c) => new scope.Segment(m.cap.add(vec(mirror(c.at))), vec(mirror(c.out)), vec(mirror(c.in))));
  // The underarms are where the marks are (the curve's ends are stretched onto them).
  left[0].point = m.left.clone();
  right[right.length - 1].point = m.right.clone();
  const hemHalf = half * 0.7;
  return new scope.Path({
    segments: [...left, ...right, m.hem.subtract(toLeft.multiply(hemHalf)), m.hem.add(toLeft.multiply(hemHalf))],
    closed: true,
    insert: false,
  });
}
