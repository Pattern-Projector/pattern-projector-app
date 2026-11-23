import { paperScope, EDIT_ANNOTATION_COLOR, markDrawnLine } from "../state";
import { SYMBOL_INK, stampSizeFromWidth } from "../../symbol-cursor";

interface StampHooks {
  saveSettings?: () => void;
}

let stampHooks: StampHooks = {};

export function setStampHooks(hooks: StampHooks) {
  stampHooks = { ...stampHooks, ...hooks };
}

let activeStampItem: paper.Item | null = null;

export function setActiveStampItem(item: paper.Item | null) {
  activeStampItem = item;
}

export function getSelectedStampItem(): paper.Item | null {
  if (activeStampItem && activeStampItem.data?.isStamp && activeStampItem.selected && activeStampItem.project === paperScope?.project) {
    return activeStampItem;
  }
  if (paperScope) {
    for (const item of paperScope.project.selectedItems) {
      let curr: paper.Item | null = item;
      while (curr && !curr.data?.isStamp && curr.parent && curr.parent.className !== 'Layer') {
        curr = curr.parent;
      }
      if (curr && curr.data?.isStamp) {
        return curr;
      }
    }
  }
  return null;
}


/** A stamp's size, kept as it's placed and resized. Stamps from before then are worked out from how wide they're drawn. */
export function stampSizeOf(stamp: paper.Item): number {
  const size = stamp.data?.size;
  return typeof size === "number" && size > 0 ? size : stampSizeFromWidth(stamp.data?.icon, stamp.bounds.width);
}

/** Notes a stamp being resized by `factor`. Call it before scaling, so an older stamp's size is read first. */
export function noteStampScaled(stamp: paper.Item, factor: number) {
  stamp.data.size = stampSizeOf(stamp) * factor;
}

/** Notes a stamp being turned by `degrees`, so the next one can be placed the same way round. */
export function noteStampTurned(stamp: paper.Item, degrees: number) {
  const turned = ((stamp.data?.rotation || 0) + degrees) % 360;
  stamp.data.rotation = turned < 0 ? turned + 360 : turned;
}

/** The star's points, and how far in its corners between them are, as a share of its outer radius. */
const STAR_INNER = 0.42;

/**
 * Draws a stamp's marks into its group, centred on `at`, `size` being its base size in pattern
 * units. Every stamp is drawn from lines and shapes, so it looks the same everywhere (no font).
 */
export function drawStampMarks(group: paper.Group, icon: string, at: paper.Point, size: number) {
  if (!paperScope) return;
  const scope = paperScope;
  const point = (dx: number, dy: number) => new scope.Point(at.x + dx, at.y + dy);
  const line = (dx1: number, dy1: number, dx2: number, dy2: number) => new scope.Path.Line(point(dx1, dy1), point(dx2, dy2));
  let marks: paper.Path[];
  if (icon === "svg-buttonhole") {
    const half = size * 0.4;
    const cap = half * 0.5;
    marks = [line(-half, 0, half, 0), line(-half, -cap, -half, cap), line(half, -cap, half, cap)];
  } else if (icon === "close") {
    const r = (size * SYMBOL_INK.cross) / 2;
    marks = [line(-r, -r, r, r), line(-r, r, r, -r)];
  } else if (icon === "add_circle") {
    // A circle with a cross through it, out to the edge.
    const r = (size * SYMBOL_INK.circle) / 2;
    marks = [new scope.Path.Circle(at, r), line(-r, 0, r, 0), line(0, -r, 0, r)];
  } else if (icon === "star") {
    const outer = size * SYMBOL_INK.starRadius;
    const star = new scope.Path();
    for (let i = 0; i < 10; i++) {
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const radius = i % 2 === 0 ? outer : outer * STAR_INNER;
      star.add(point(radius * Math.cos(angle), radius * Math.sin(angle)));
    }
    star.closed = true;
    star.fillColor = new scope.Color(EDIT_ANNOTATION_COLOR);
    star.strokeJoin = "round";
    marks = [star];
  } else {
    marks = [new scope.Path.Circle(at, (size * SYMBOL_INK.circle) / 2)];
  }
  marks.forEach((mark) => {
    mark.strokeColor = new scope.Color(EDIT_ANNOTATION_COLOR);
    // Widened with the zoom like other drawn lines, so a stamp doesn't turn into a blob zoomed out.
    mark.strokeScaling = false;
    markDrawnLine(mark);
    mark.strokeCap = "round";
    group.addChild(mark);
  });
}
