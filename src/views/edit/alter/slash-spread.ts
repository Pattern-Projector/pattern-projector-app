import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { AlterNodeBackup, SlashMethod, SpreadDirection, SpreadType, SpreadUnit } from "./types";
import { t } from "@/lib/i18n";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { renderOriginalGhost, resetAlteredLayer, splitPathAtCrossings } from "./utils";
import { addHaloText, addHingeMarker, addSpreadWedge, GUIDE_PURPLE, insetHinge } from "./draw";

/**
 * The cut: a dashed line with a handle at each end to drag. With `labelled`, the handles are named
 * and the line shows its length and angle, as the bust adjustment's guides do.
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

  const handles: Array<["start" | "end", paper.Point, string]> = [
    ["start", p1, t("Edit.cutStart")],
    ["end", p2, t("Edit.cutEnd")],
  ];
  for (const [name, at, label] of handles) {
    const handle = new scope.Path.Circle(at, 6.5 / zoom);
    handle.fillColor = new scope.Color("#ffffff");
    handle.strokeColor = new scope.Color(GUIDE_PURPLE);
    handle.strokeWidth = 2;
    handle.strokeScaling = false;
    handle.data = { isHelper: true, isSlashHandle: name };
    hGroup.addChild(handle);
    // The label goes beyond the end, away from the line.
    if (labelled) addHaloText(hGroup, at.add(at.subtract(name === "start" ? p2 : p1).normalize(16 / zoom)).add(new scope.Point(0, 3 / zoom)), label, 10, "#1e1b4b");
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

/**
 * Where a new cut goes: down the middle of the piece, top to bottom, so it opens at the hem from
 * a pivot at the top. Its ends can be dragged from there.
 */
export function defaultSlashLine(layer: paper.Layer): { start: paper.Point; end: paper.Point } | null {
  const items = layer.children.filter((i) => !i.data?.isHelper && i.name !== "fabricBoundary");
  if (items.length === 0) return null;
  const bounds = items.slice(1).reduce((b, i) => b.unite(i.bounds), items[0].bounds);
  if (bounds.width < 1 || bounds.height < 1) return null;
  return {
    start: new paper.Point(bounds.center.x, bounds.top),
    end: new paper.Point(bounds.center.x, bounds.bottom),
  };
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
