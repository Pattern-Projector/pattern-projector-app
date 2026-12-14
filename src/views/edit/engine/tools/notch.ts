import { paperScope, settings, EDIT_ANNOTATION_COLOR } from "../state";
import { inkKey } from "../ink";

/** The notch picked with the notch tool, so Delete can take it away. */
let activeNotch: paper.Item | null = null;
/** A ring round the picked notch: notches are small, so the selection alone is hard to see. */
let notchRing: paper.Path | null = null;

/** The notch an item is part of (a notch is a group of one or more marks), or null. */
export function notchOf(item: paper.Item | null): paper.Item | null {
  let curr: paper.Item | null = item;
  let found: paper.Item | null = null;
  while (curr && curr.className !== "Layer") {
    if (curr.data?.isNotch) found = curr;
    curr = curr.parent;
  }
  return found;
}

export function setActiveNotch(notch: paper.Item | null) {
  if (activeNotch && activeNotch !== notch) activeNotch.selected = false;
  activeNotch = notch;
  if (notch) notch.selected = true;
  updateNotchRing();
}

export function getActiveNotch(): paper.Item | null {
  if (activeNotch && activeNotch.selected && activeNotch.project === paperScope?.project) return activeNotch;
  return null;
}

/** Draws the ring round the picked notch while the notch tool is on (on each redraw). */
export function updateNotchRing() {
  notchRing?.remove();
  notchRing = null;
  const notch = settings.activeTool === "notch" ? getActiveNotch() : null;
  if (!notch || !paperScope) return;
  const zoom = paperScope.view.zoom || settings.zoom || 1;
  const radius = Math.max(notch.bounds.width, notch.bounds.height) / 2 + 6 / zoom;
  notchRing = new paperScope.Path.Circle(notch.bounds.center, radius);
  notchRing.strokeColor = inkKey();
  notchRing.strokeWidth = 2;
  notchRing.strokeScaling = false;
  notchRing.data = { isHelper: true };
}

/** How many marks a notch can have. */
export const MAX_NOTCH_COUNT = 5;
/** A notch mark is a long, narrow triangle: its base on the outline, its point going in. */
export const NOTCH_LENGTH = 28;
export const NOTCH_WIDTH = 12;
/** The space between the marks of a double or triple notch, so they read as separate marks when projected (1/8 inch). */
export const NOTCH_GAP = 12;

/** Clamps a notch count to 1 to MAX_NOTCH_COUNT. */
export function clampNotchCount(n: number): number {
  return Math.max(1, Math.min(MAX_NOTCH_COUNT, Math.round(n || 1)));
}

/**
 * Draws a notch's marks into its group: `count` of them side by side, centred on `at`, along
 * `tangent`, pointing in along `inward`.
 */
export function drawNotchMarks(group: paper.Group, at: paper.Point, tangent: paper.Point, inward: paper.Point, count: number) {
  if (!paperScope) return;
  const scope = paperScope;
  const color = new scope.Color(EDIT_ANNOTATION_COLOR);
  const n = clampNotchCount(count);
  group.removeChildren();
  for (let i = 0; i < n; i++) {
    const base = at.add(tangent.multiply((i - (n - 1) / 2) * (NOTCH_WIDTH + NOTCH_GAP)));
    const mark = new scope.Path([
      base.add(tangent.multiply(-NOTCH_WIDTH / 2)),
      base.add(inward.multiply(NOTCH_LENGTH)),
      base.add(tangent.multiply(NOTCH_WIDTH / 2)),
    ]);
    mark.closed = true;
    mark.data = { isNotch: true };
    mark.fillColor = color;
    mark.strokeColor = color;
    mark.strokeWidth = 1;
    mark.strokeScaling = false;
    group.addChild(mark);
  }
  group.data = { ...group.data, isNotch: true, notchType: n };
}

/** How many marks a notch has. */
export function notchCount(notch: paper.Item): number {
  return notch.children?.filter((c) => c.className === "Path").length || 1;
}

/** Where a drawn notch is, which way it points and how many marks it has, or null. */
export function notchPlacement(notch: paper.Item) {
  if (!paperScope) return null;
  const marks = (notch.children ?? []).filter((c): c is paper.Path => c.className === "Path" && (c as paper.Path).segments.length === 3);
  if (marks.length === 0) return null;
  const first = marks[0];
  const [left, tip, right] = first.segments.map((seg) => seg.point);
  const tangent = right.subtract(left).normalize();
  const inward = tip.subtract(left.add(right).divide(2)).normalize();
  // The middle of the bases, so the marks stay centred where they were.
  const at = marks
    .reduce((sum, m) => sum.add(m.segments[0].point.add(m.segments[2].point).divide(2)), new paperScope.Point(0, 0))
    .divide(marks.length);
  return { at, tangent, inward, count: marks.length };
}

/** Changes how many marks a notch has, keeping where it is and which way it points. */
export function setNotchCount(notch: paper.Item, count: number) {
  if (notch.className !== "Group") return;
  const placed = notchPlacement(notch);
  if (!placed) return;
  drawNotchMarks(notch as paper.Group, placed.at, placed.tangent, placed.inward, count);
  updateNotchRing();
}
