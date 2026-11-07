import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { AlterNodeBackup, SlashMethod, SpreadDirection, SpreadType, SpreadUnit } from "./types";
import { alterState, clearHelpers, getHelperGroup } from "./state";

export function drawSlashHelpers(p1: paper.Point, p2: paper.Point) {
  if (!Engine.paperScope || !Engine.paperScope.project) return;
  const scope = Engine.paperScope;
  const zoom = Engine.settings?.zoom || 1;

  clearHelpers();
  const hGroup = getHelperGroup();

  // 1. Red dashed line for the slash cut
  const line = new scope.Path.Line(p1, p2);
  line.strokeColor = new scope.Color("#ef4444");
  line.dashArray = [4, 4];
  line.strokeWidth = 1.5;
  line.strokeScaling = false;
  line.data = { isHelper: true };
  hGroup.addChild(line);

  // 2. Pivot handle at p1 (Blue circle)
  const handleP1 = new scope.Path.Circle(p1, 6 / zoom);
  handleP1.fillColor = new scope.Color("#2563eb");
  handleP1.strokeColor = new scope.Color("#ffffff");
  handleP1.strokeWidth = 1.5;
  handleP1.strokeScaling = false;
  handleP1.data = { isHelper: true, isSlashHandle: "start" };
  hGroup.addChild(handleP1);

  // 3. End handle at p2 (Red circle)
  const handleP2 = new scope.Path.Circle(p2, 6 / zoom);
  handleP2.fillColor = new scope.Color("#ef4444");
  handleP2.strokeColor = new scope.Color("#ffffff");
  handleP2.strokeWidth = 1.5;
  handleP2.strokeScaling = false;
  handleP2.data = { isHelper: true, isSlashHandle: "end" };
  hGroup.addChild(handleP2);

  // 4. Angle label near the midpoint
  const mid = p1.add(p2).divide(2);
  const angleText = new scope.PointText({
    point: mid.add(new scope.Point(8 / zoom, -8 / zoom)),
    content: `${getSlashAngle()}°`,
    fillColor: new scope.Color("#ef4444"),
    fontSize: 12 / zoom,
    fontFamily: "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif",
    fontWeight: "bold",
  });
  angleText.data = { isHelper: true };
  hGroup.addChild(angleText);

  hGroup.bringToFront();
}

export function getSlashAngle(): number {
  if (!alterState.slashStart || !alterState.slashEnd) return 0;
  const delta = alterState.slashEnd.subtract(alterState.slashStart);
  let deg = delta.angle;
  if (deg < 0) deg += 360;
  return Math.round(deg * 10) / 10;
}

export function setSlashAngle(newDeg: number) {
  if (!alterState.slashStart || !alterState.slashEnd) return;
  const p1 = alterState.slashStart;
  const length = alterState.slashEnd.subtract(p1).length;
  const rad = (newDeg * Math.PI) / 180;
  const newP2 = new paper.Point(p1.x + length * Math.cos(rad), p1.y + length * Math.sin(rad));

  performSlash(p1, newP2);
}

export function setSlashMethod(method: SlashMethod) {
  alterState.slashMethod = method;
  if (alterState.slashStart && alterState.slashEnd) {
    performSlash(alterState.slashStart, alterState.slashEnd);
  }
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
  const origLayer = alterState.originalLayerName
    ? Engine.paperScope.project.layers.find((l) => l.name === alterState.originalLayerName)
    : null;

  const alteredLayer = alterState.alteredLayerName
    ? Engine.paperScope.project.layers.find((l) => l.name === alterState.alteredLayerName)
    : null;

  if (origLayer && alteredLayer) {
    alteredLayer.removeChildren();
    for (const item of origLayer.children) {
      if (!item.data?.isHelper && item.name !== "fabricBoundary") {
        const cloned = item.clone({ insert: false, deep: true });
        alteredLayer.addChild(cloned);
      }
    }
  }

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

      intersections.sort((a, b) => b.offset - a.offset);

      let remaining: paper.Path = path;
      const splitPairs: Array<{ p1: paper.Path; p2: paper.Path }> = [];

      for (const ix of intersections) {
        const split = remaining.splitAt(ix.offset);
        if (split) {
          splitPairs.push({ p1: remaining, p2: split });
        }
      }

      const pathPieces = [remaining, ...splitPairs.map((s) => s.p2)];
      for (const piece of pathPieces) {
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

  alterState.slashSpreadStep = "spread";
  drawSlashHelpers(p1, p2);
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
      const armLength = vLine.length;
      if (armLength < 1) return;

      const angleRad = (direction === "add" ? amountPx : -amountPx) / armLength;
      const angleDeg = (-angleRad * 180) / Math.PI;

      alterState.currentSpreadAngle = angleDeg;
      for (const backup of alterState.movedNodes) {
        const seg = backup.segment;
        seg.point = seg.point.rotate(angleDeg, p1);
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
          item.rotate(-alterState.currentSpreadAngle, p1);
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
      const armLength = vLine.length;
      if (armLength < 1) return;

      const angleRad = (direction === "add" ? amountPx : -amountPx) / armLength;
      const angleDeg = (-angleRad * 180) / Math.PI;

      alterState.currentSpreadAngle = angleDeg;
      for (const item of alterState.splitSideB) {
        if (item && item.project) {
          item.rotate(angleDeg, p1);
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
