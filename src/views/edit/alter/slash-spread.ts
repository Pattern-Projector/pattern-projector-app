import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { AlterNodeBackup, SlashMethod, SpreadDirection, SpreadType, SpreadUnit } from "./types";
import { t } from "@/lib/i18n";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { renderOriginalGhost, resetAlteredLayer, splitPathAtCrossings } from "./utils";
import { addHaloText, addHingeMarker, addSpreadWedge, GUIDE_PURPLE, insetHinge } from "./draw";

/** The ends' names: darker than the other labels on the cut. */
const LABEL_DARK = "#1e1b4b";

/**
 * The cut: a dashed line with a handle at each end to drag. With `labelled`, a pivot's ends are
 * named (the pivot, and the end that spreads or overlaps) and the line shows its length and angle.
 */
export function drawSlashHelpers(p1: paper.Point, p2: paper.Point, labelled = false) {
  if (!Engine.paperScope || !Engine.paperScope.project) return;
  const scope = Engine.paperScope;
  const zoom = Engine.settings?.zoom || 1;

  clearHelpers();
  const hGroup = getHelperGroup();
  if (labelled) renderOriginalGhost();

  const line = new scope.Path.Line(p1, p2);
  line.strokeColor = new scope.Color(GUIDE_PURPLE);
  line.dashArray = [4, 4];
  line.strokeWidth = 1.5;
  line.strokeScaling = false;
  line.data = { isHelper: true };
  hGroup.addChild(line);

  const handleRadius = 6.5;
  const handles: Array<["start" | "end", paper.Point, paper.Point]> = [
    ["start", p1, p2],
    ["end", p2, p1],
  ];
  // A parallel spread moves the whole side, so neither end is special.
  const pivot = alterState.spreadType !== "parallel";
  const openLabel = alterState.spreadDirection === "remove" ? t("Common.overlap") : t("Edit.spread");
  for (const [name, at, other] of handles) {
    const handle = new scope.Path.Circle(at, handleRadius / zoom);
    handle.fillColor = new scope.Color("#ffffff");
    handle.strokeColor = new scope.Color(GUIDE_PURPLE);
    handle.strokeWidth = 2;
    handle.strokeScaling = false;
    handle.data = { isHelper: true, isSlashHandle: name };
    hGroup.addChild(handle);
    if (labelled && pivot) labelBeyond(hGroup, at, other, name === "start" ? t("Edit.pivotShort") : openLabel, handleRadius);
  }

  if (labelled) {
    const vec = p2.subtract(p1);
    const unit = alterState.spreadUnit;
    const length = unit === "cm" ? `${((vec.length / 96) * 2.54).toFixed(1)} cm` : `${(vec.length / 96).toFixed(2)} in`;
    const side = new scope.Point(-vec.y, vec.x).normalize(12 / zoom);
    addHaloText(hGroup, p1.add(p2).divide(2).add(side), `${length} • ${getSlashAngle()}°`, 9);
  }

  hGroup.bringToFront();
}

/** A handle's name, just past the end of the line, clear of the handle. */
function labelBeyond(group: paper.Group, at: paper.Point, other: paper.Point, label: string, handleRadius: number) {
  const zoom = Engine.settings?.zoom || 1;
  const size = 10;
  const out = at.subtract(other);
  const dir = out.length > 1e-4 ? out.normalize() : new paper.Point(1, 0);
  const anchor = at.add(dir.multiply((handleRadius + 6) / zoom));
  if (Math.abs(dir.x) >= 0.5) {
    // Beside the handle, reading away from it, centred on it.
    addHaloText(group, anchor.add(new paper.Point(0, (size * 0.35) / zoom)), label, size, LABEL_DARK, dir.x > 0 ? "left" : "right");
  } else {
    // Above or below it.
    addHaloText(group, anchor.add(new paper.Point(0, dir.y > 0 ? (size * 0.8) / zoom : 0)), label, size, LABEL_DARK);
  }
}

function getSlashAngle(): number {
  if (!alterState.slashStart || !alterState.slashEnd) return 0;
  const delta = alterState.slashEnd.subtract(alterState.slashStart);
  let deg = delta.angle;
  if (deg < 0) deg += 360;
  return Math.round(deg * 10) / 10;
}

/**
 * Where the cut crosses the piece's outline nearest its start and its end (the cut's own ends
 * where it doesn't cross). Measured on the piece as it was, so spreading doesn't move them.
 */
function cutEdges(p1: paper.Point, p2: paper.Point): { near: paper.Point; far: paper.Point } {
  const scope = Engine.paperScope!;
  const layer = scope.project.layers.find((l) => l.name === alterState.originalLayerName);
  const vec = p2.subtract(p1);
  if (!layer || vec.length < 1e-4) return { near: p1.clone(), far: p2.clone() };
  const dir = vec.normalize();
  const probe = new scope.Path.Line({ from: p1.subtract(dir.multiply(10000)), to: p2.add(dir.multiply(10000)), insert: false });
  const paths = layer.getItems({
    match: (i: paper.Item) => !i.data?.isHelper && i.name !== "fabricBoundary" && (i instanceof scope.Path || i instanceof scope.CompoundPath),
  }) as paper.PathItem[];
  let near: paper.Point | null = null;
  let far: paper.Point | null = null;
  for (const path of paths) {
    for (const hit of path.getIntersections(probe)) {
      if (!near || hit.point.getDistance(p1) < near.getDistance(p1)) near = hit.point;
      if (!far || hit.point.getDistance(p2) < far.getDistance(p2)) far = hit.point;
    }
  }
  return { near: near ?? p1.clone(), far: far ?? p2.clone() };
}

/**
 * The cut's guides with the spread on them: the hinge at the seam line, and the gap the spread
 * opens (or the overlap it takes in) shaded with how much.
 */
function drawSpreadHelpers(edges: { near: paper.Point; far: paper.Point }, hinge: paper.Point) {
  const p1 = alterState.slashStart;
  const p2 = alterState.slashEnd;
  if (!p1 || !p2) return;
  drawSlashHelpers(p1, p2, true);
  const hGroup = getHelperGroup();
  const remove = alterState.spreadDirection === "remove";
  if (alterState.spreadType === "pivot") {
    addHingeMarker(hGroup, hinge, edges.near, edges.far);
    if (alterState.currentSpreadAngle !== 0) {
      addSpreadWedge(hGroup, [hinge, edges.far, edges.far.rotate(alterState.currentSpreadAngle, hinge)], remove);
    }
  } else if (alterState.currentSpreadTranslation && alterState.currentSpreadTranslation.length > 0.5) {
    const move = alterState.currentSpreadTranslation;
    addSpreadWedge(hGroup, [edges.near, edges.far, edges.far.add(move), edges.near.add(move)], remove);
  }
  // The handles and their names stay on top of the shading.
  for (const item of [...hGroup.children]) {
    if (item.data?.isSlashHandle || item instanceof paper.PointText) item.bringToFront();
  }
  hGroup.bringToFront();
}

/** What floats over the canvas: the cut is kept out from under it. */
const OVERLAYS = ".app-rail, .edit-panel-strip, .edit-drawer-slot, .edit-drawer-toggle";

/**
 * A clear stretch across the canvas, on screen, clear of the rail, the toolbar and the drawer:
 * level with the middle of the piece (or of the canvas) if there's room there, or else the
 * nearest height that has room, or the widest there is.
 */
function clearScreenSpan(canvas: DOMRect, aimY: number): { y: number; left: number; right: number } {
  const overlays = [...document.querySelectorAll<HTMLElement>(OVERLAYS)]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  // A handle's reach above and below the line, with room for the drawer to grow a row (starting
  // the alteration adds the altered piece to its list).
  const reach = 56;
  const spanAt = (y: number) => {
    let left = canvas.left;
    let right = canvas.right;
    for (const r of overlays) {
      if (r.bottom < y - reach || r.top > y + reach) continue;
      // Whatever's on the left pushes the start right; on the right, the end left.
      if (r.left + r.width / 2 < canvas.left + canvas.width / 2) left = Math.max(left, r.right);
      else right = Math.min(right, r.left);
    }
    return { y, left, right };
  };
  const enough = Math.min(canvas.width * 0.5, 360);
  const top = canvas.top + reach * 2;
  const bottom = canvas.bottom - reach;
  const aim = Math.max(top, Math.min(bottom, aimY));
  let widest = spanAt(aim);
  for (let step = 0; step <= 24; step++) {
    for (const y of step === 0 ? [aim] : [aim - step * 20, aim + step * 20]) {
      if (y < top || y > bottom) continue;
      const span = spanAt(y);
      if (span.right - span.left >= enough) return span;
      if (span.right - span.left > widest.right - widest.left) widest = span;
    }
  }
  return widest;
}

/**
 * Where a new cut goes: straight across the screen through the piece (`piece`, its bounds), most
 * of the width that's clear, so it's easy to see and drag into place, and its ends aren't under
 * the drawer. Its start, on the left, is the pivot.
 */
export function defaultSlashLine(piece?: paper.Rectangle | null): { start: paper.Point; end: paper.Point } | null {
  const view = Engine.paperScope?.view;
  if (!view || view.bounds.width < 1 || view.bounds.height < 1) return null;
  const canvas = (view.element as HTMLElement | undefined)?.getBoundingClientRect();
  if (!canvas || canvas.width < 1 || canvas.height < 1) {
    const b = view.bounds;
    const inset = b.width * 0.1;
    return {
      start: new paper.Point(b.left + inset, b.center.y),
      end: new paper.Point(b.right - inset, b.center.y),
    };
  }
  const pieceMiddle = piece && piece.height > 0 ? view.projectToView(piece.center).y + canvas.top : null;
  const { y, left, right } = clearScreenSpan(canvas, pieceMiddle ?? canvas.top + canvas.height / 2);
  const inset = Math.min(60, (right - left) * 0.15);
  const toPattern = (x: number) => view.viewToProject(new paper.Point(x - canvas.left, y - canvas.top));
  return { start: toPattern(left + inset), end: toPattern(right - inset) };
}

export function performSlash(p1: paper.Point, p2: paper.Point) {
  if (!Engine.paperScope || !Engine.paperScope.project) return;
  const scope = Engine.paperScope;

  alterState.slashStart = p1.clone();
  alterState.slashEnd = p2.clone();

  // Extended line for splitting / testing
  const vLine = p2.subtract(p1);
  if (vLine.length < 1e-4) return;

  const extendedSlash = new scope.Path.Line(
    p1.subtract(vLine.normalize(10000)),
    p2.add(vLine.normalize(10000))
  );

  const getSide = (pt: paper.Point): number => {
    const v1 = p2.subtract(p1);
    const v2 = pt.subtract(p1);
    return v1.x * v2.y - v1.y * v2.x;
  };

  // Reset any previous transformation accumulator state
  alterState.currentSpreadAngle = 0;
  alterState.currentSpreadTranslation = null;
  alterState.movedNodes = [];
  alterState.splitSideA = [];
  alterState.splitSideB = [];

  // Always recreate the preview layer cleanly from the original layer
  const { alteredLayer } = resetAlteredLayer();

  const layer = alteredLayer || Engine.paperScope.project.activeLayer;

  // Flatten any shapes and collect all paths in preview layer
  const pathsToProcess: paper.Path[] = [];
  const rawItems = layer.getItems({
    match: (i: paper.Item) =>
      !i.data?.isHelper &&
      i.name !== "fabricBoundary" &&
      i.className !== "Layer" &&
      (i.className === "Path" || i.className === "Shape" || i.className === "CompoundPath")
  });

  for (const item of rawItems) {
    if (item.className === "Shape") {
      const converted = (item as paper.Shape).toPath(false);
      item.remove();
      layer.addChild(converted);
      pathsToProcess.push(converted);
    } else if (item.className === "CompoundPath") {
      const children = [...(item as paper.CompoundPath).children];
      item.remove();
      for (const ch of children) {
        if (ch.className === "Path") {
          layer.addChild(ch);
          pathsToProcess.push(ch as paper.Path);
        }
      }
    } else if (item.className === "Path") {
      pathsToProcess.push(item as paper.Path);
    }
  }

  const sideA: paper.Item[] = [];
  const sideB: paper.Item[] = [];
  const movedNodes: AlterNodeBackup[] = [];

  if (alterState.slashMethod === "move_nodes") {
    // In move_nodes mode, keep pieces intact and collect all segments on Side B (< 0)
    for (const p of pathsToProcess) {
      let hasSideBNode = false;
      for (const seg of p.segments) {
        if (getSide(seg.point) < 0) {
          hasSideBNode = true;
          movedNodes.push({
            segment: seg,
            point: seg.point.clone(),
            handleIn: seg.handleIn.clone(),
            handleOut: seg.handleOut.clone(),
          });
        }
      }
      if (hasSideBNode) {
        sideB.push(p);
      } else {
        sideA.push(p);
      }
    }
  } else {
    // Cut mode: physically split paths at slash line
    const processPath = (path: paper.Path) => {
      let intersections = path.getIntersections(extendedSlash);

      if (intersections.length === 0) {
        if (getSide(path.bounds.center) >= 0) sideA.push(path);
        else sideB.push(path);
        return;
      }

      if (path.closed) {
        path.splitAt(intersections[0].offset);
        intersections = path.getIntersections(extendedSlash);
      }

      for (const piece of splitPathAtCrossings(path, intersections)) {
        if (getSide(piece.bounds.center) >= 0) sideA.push(piece);
        else sideB.push(piece);
      }
    };

    for (const p of pathsToProcess) {
      processPath(p);
    }
  }

  extendedSlash.remove();

  alterState.splitSideA = sideA;
  alterState.splitSideB = sideB;
  alterState.movedNodes = movedNodes;

  applySpread();
}

export function applySpread(
  amount: number = alterState.spreadAmount,
  unit: SpreadUnit = alterState.spreadUnit,
  direction: SpreadDirection = alterState.spreadDirection,
  type: SpreadType = alterState.spreadType,
  method: SlashMethod = alterState.slashMethod
) {
  if (!alterState.slashStart || !alterState.slashEnd) return;

  alterState.spreadAmount = amount;
  alterState.spreadUnit = unit;
  alterState.spreadDirection = direction;
  alterState.spreadType = type;
  alterState.slashMethod = method;

  const p1 = alterState.slashStart;
  const p2 = alterState.slashEnd;
  const vLine = p2.subtract(p1);
  const amountPx = unit === "cm" ? (amount / 2.54) * 96 : amount * 96;
  // The piece turns about the seam line where the cut starts, not its cut edge.
  const edges = cutEdges(p1, p2);
  const hinge = insetHinge(edges.near, edges.far);
  moveSideB(p1, vLine, amountPx, direction, type, edges, hinge);
  drawSpreadHelpers(edges, hinge);
}

/** Moves the far side of the cut: turned about the hinge, or straight out from the cut. */
function moveSideB(
  p1: paper.Point,
  vLine: paper.Point,
  amountPx: number,
  direction: SpreadDirection,
  type: SpreadType,
  edges: { near: paper.Point; far: paper.Point },
  hinge: paper.Point,
) {
  // Normal pointing into Side B: getSide(pt) = vLine.x * v2.y - vLine.y * v2.x < 0
  const normal = new paper.Point(vLine.y, -vLine.x).normalize();

  if (alterState.slashMethod === "move_nodes") {
    // 1. Restore baseline node positions & handles
    for (const backup of alterState.movedNodes) {
      backup.segment.point = backup.point.clone();
      backup.segment.handleIn = backup.handleIn.clone();
      backup.segment.handleOut = backup.handleOut.clone();
    }

    // 2. Transform nodes
    if (type === "pivot") {
      const armLength = edges.far.getDistance(hinge);
      if (armLength < 1) return;

      const angleRad = (direction === "add" ? amountPx : -amountPx) / armLength;
      const angleDeg = (-angleRad * 180) / Math.PI;

      alterState.currentSpreadAngle = angleDeg;
      alterState.currentSpreadPivot = hinge.clone();
      for (const backup of alterState.movedNodes) {
        const seg = backup.segment;
        seg.point = seg.point.rotate(angleDeg, hinge);
        if (!seg.handleIn.isZero()) seg.handleIn = seg.handleIn.rotate(angleDeg);
        if (!seg.handleOut.isZero()) seg.handleOut = seg.handleOut.rotate(angleDeg);
      }
    } else {
      // Parallel
      const translation = normal.multiply(direction === "add" ? amountPx : -amountPx);
      alterState.currentSpreadTranslation = translation;
      for (const backup of alterState.movedNodes) {
        backup.segment.point = backup.segment.point.add(translation);
      }
    }
  } else {
    // Cut mode
    if (alterState.splitSideB.length === 0) return;

    // 1. Revert previous spread
    if (alterState.currentSpreadAngle !== 0) {
      for (const item of alterState.splitSideB) {
        if (item && item.project) {
          item.rotate(-alterState.currentSpreadAngle, alterState.currentSpreadPivot ?? p1);
        }
      }
      alterState.currentSpreadAngle = 0;
    }
    if (alterState.currentSpreadTranslation) {
      const inv = alterState.currentSpreadTranslation.multiply(-1);
      for (const item of alterState.splitSideB) {
        if (item && item.project) {
          item.translate(inv);
        }
      }
      alterState.currentSpreadTranslation = null;
    }

    // 2. Apply new spread
    if (type === "pivot") {
      const armLength = edges.far.getDistance(hinge);
      if (armLength < 1) return;

      const angleRad = (direction === "add" ? amountPx : -amountPx) / armLength;
      const angleDeg = (-angleRad * 180) / Math.PI;

      alterState.currentSpreadAngle = angleDeg;
      alterState.currentSpreadPivot = hinge.clone();
      for (const item of alterState.splitSideB) {
        if (item && item.project) {
          item.rotate(angleDeg, hinge);
        }
      }
    } else {
      // Parallel spread
      const translation = normal.multiply(direction === "add" ? amountPx : -amountPx);
      alterState.currentSpreadTranslation = translation;
      for (const item of alterState.splitSideB) {
        if (item && item.project) {
          item.translate(translation);
        }
      }
    }
  }
}
