import * as Engine from "@/views/edit/engine";
import { alterState, getHelperGroup } from "./state";

export function parseLengthToPx(str: string, defaultUnit: "in" | "cm" = "in"): number {
  if (!str) return 0;
  const trimmed = str.trim().toLowerCase();
  let unit = defaultUnit;
  let numStr = trimmed;

  if (trimmed.endsWith("cm")) {
    unit = "cm";
    numStr = trimmed.replace("cm", "").trim();
  } else if (trimmed.endsWith("mm")) {
    const mm = parseFloat(trimmed.replace("mm", "").trim());
    return isNaN(mm) ? 0 : (mm / 10 / 2.54) * 96;
  } else if (trimmed.endsWith("in") || trimmed.endsWith('"')) {
    unit = "in";
    numStr = trimmed.replace(/in|"|''/g, "").trim();
  }

  let val = 0;
  if (numStr.includes("/")) {
    const parts = numStr.split(/\s+/);
    if (parts.length === 2) {
      const whole = parseFloat(parts[0]);
      const [num, den] = parts[1].split("/").map(Number);
      val = (isNaN(whole) ? 0 : whole) + (den ? num / den : 0);
    } else {
      const [num, den] = numStr.split("/").map(Number);
      val = den ? num / den : 0;
    }
  } else {
    val = parseFloat(numStr) || 0;
  }

  return unit === "cm" ? (val / 2.54) * 96 : val * 96;
}

export function formatFractionOrDecimal(val: number, unit: "in" | "cm" = "in"): string {
  if (unit === "cm") {
    return Number(val.toFixed(2)).toString();
  }
  if (Math.abs(val) < 1e-4) return "0";
  const sign = val < 0 ? "-" : "";
  const abs = Math.abs(val);
  const whole = Math.floor(abs);
  const frac = abs - whole;

  const eighths = Math.round(frac * 8);
  if (eighths === 0) return `${sign}${whole}`;
  if (eighths === 8) return `${sign}${whole + 1}`;

  let num = eighths;
  let den = 8;
  if (num % 4 === 0) {
    num /= 4;
    den = 2;
  } else if (num % 2 === 0) {
    num /= 2;
    den = 4;
  }

  return whole === 0 ? `${sign}${num}/${den}` : `${sign}${whole} ${num}/${den}`;
}

export function joinBoundaryPaths(layer: paper.Layer): paper.Path | null {
  const scope = Engine.paperScope;
  if (!scope || !layer) return null;

  const rawPaths = layer.getItems({
    match: (i: paper.Item) => !i.data?.isHelper && i.name !== "fabricBoundary" && i.className === "Path",
  }) as paper.Path[];

  if (rawPaths.length === 0) return null;

  const openCandidates = rawPaths.filter((p) => !p.closed && p.length > 20);

  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < openCandidates.length; i++) {
      const p1 = openCandidates[i];
      if (!p1.parent) continue;

      if (p1.segments.length > 2 && p1.firstSegment.point.getDistance(p1.lastSegment.point) < 20) {
        p1.closed = true;
        openCandidates.splice(i, 1);
        changed = true;
        break;
      }

      for (let j = i + 1; j < openCandidates.length; j++) {
        const p2 = openCandidates[j];
        if (!p2.parent) continue;

        const d1 = p1.firstSegment.point.getDistance(p2.firstSegment.point);
        const d2 = p1.firstSegment.point.getDistance(p2.lastSegment.point);
        const d3 = p1.lastSegment.point.getDistance(p2.firstSegment.point);
        const d4 = p1.lastSegment.point.getDistance(p2.lastSegment.point);

        const minDist = Math.min(d1, d2, d3, d4);
        if (minDist < 20) {
          p1.join(p2, 20);
          openCandidates.splice(j, 1);
          if (p1.segments.length > 2 && p1.firstSegment.point.getDistance(p1.lastSegment.point) < 20) {
            p1.closed = true;
            openCandidates.splice(i, 1);
          }
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }

  const allPaths = layer.getItems({
    match: (i: paper.Item) => !i.data?.isHelper && i.name !== "fabricBoundary" && i.className === "Path",
  }) as paper.Path[];

  allPaths.sort((a, b) => (b.bounds.width * b.bounds.height) - (a.bounds.width * a.bounds.height));
  return allPaths[0] || null;
}

export function detectBodiceOrientation(layer: paper.Layer, bounds: paper.Rectangle): {
  isCfOnRight: boolean;
  needsRotate90: boolean;
} {
  const paths = layer.getItems({
    match: (i: paper.Item) =>
      !i.data?.isHelper &&
      i.name !== "fabricBoundary" &&
      i.className === "Path" &&
      (!bounds || bounds.intersects(i.bounds)),
  }) as paper.Path[];

  let pieceBounds: paper.Rectangle | null = null;
  for (const p of paths) {
    pieceBounds = pieceBounds ? pieceBounds.unite(p.bounds) : p.bounds.clone();
  }
  const refCenter = pieceBounds ? pieceBounds.center : bounds.center;

  // 1. Text items indicating CF or fold
  const texts = layer.getItems({
    match: (i: paper.Item) =>
      (i.className === "PointText" || Boolean((i as any).content)) &&
      (!bounds || bounds.intersects(i.bounds)),
  });
  for (const t of texts) {
    const content = ((t as any).content || "").toLowerCase();
    if (
      content.includes("center front") ||
      content.includes("centre front") ||
      content.includes("place on fold") ||
      /\bcf\b/.test(content) ||
      content.includes("fold")
    ) {
      if (t.bounds.center.x > refCenter.x + 5) {
        return { isCfOnRight: true, needsRotate90: false };
      }
      if (t.bounds.center.x < refCenter.x - 5) {
        return { isCfOnRight: false, needsRotate90: false };
      }
    }
  }

  // 2. Straight boundary segments
  let rightVertLength = 0;
  let leftVertLength = 0;
  let horizLength = 0;

  for (const p of paths) {
    for (const c of p.curves) {
      const p1 = c.point1;
      const p2 = c.point2;
      const dx = Math.abs(p2.x - p1.x);
      const dy = Math.abs(p2.y - p1.y);
      const len = c.length;

      const isStraight = c.isLinear() || (c.handle1.length < 2 && c.handle2.length < 2);
      if (isStraight && len > 20) {
        if (dy > dx * 1.5) {
          const midX = (p1.x + p2.x) / 2;
          if (midX > refCenter.x) {
            rightVertLength += len;
          } else {
            leftVertLength += len;
          }
        } else if (dx > dy * 1.5) {
          horizLength += len;
        }
      }
    }
  }

  const isHorizontalPiece = pieceBounds
    ? pieceBounds.width > pieceBounds.height * 1.35
    : bounds.width > bounds.height * 1.35;
  const needsRotate90 = isHorizontalPiece && horizLength > (rightVertLength + leftVertLength);
  const isCfOnRight = rightVertLength > leftVertLength * 1.15;

  return { isCfOnRight, needsRotate90 };
}

export function renderOriginalGhost() {
  if (!Engine.paperScope || !Engine.paperScope.project || !alterState.originalLayerName) return;
  const scope = Engine.paperScope;
  const origLayer = scope.project.layers.find((l) => l.name === alterState.originalLayerName);
  if (!origLayer) return;

  const hGroup = getHelperGroup();
  const existingGhost = hGroup.children.find((c) => c.data?.isOriginalGhost);
  if (existingGhost) existingGhost.remove();

  if (!alterState.showOriginalPiece) return;

  const ghostGroup = new scope.Group();
  ghostGroup.data = { isHelper: true, isOriginalGhost: true };

  for (const item of origLayer.children) {
    if (!item.data?.isHelper && item.name !== "fabricBoundary") {
      const cloned = item.clone({ insert: false, deep: true });
      cloned.data = { isHelper: true, isOriginalGhost: true };
      const styleGhost = (it: paper.Item) => {
        if (it instanceof scope.Path || it instanceof scope.CompoundPath) {
          it.strokeColor = new scope.Color("#3b82f6");
          it.dashArray = [5, 4];
          it.strokeWidth = 1.5;
          it.strokeScaling = false;
          it.opacity = 0.6;
          if (it.fillColor) it.fillColor = null;
        } else if (it instanceof scope.Group) {
          for (const ch of it.children) {
            styleGhost(ch);
          }
        }
      };
      styleGhost(cloned);
      ghostGroup.addChild(cloned);
    }
  }

  hGroup.insertChild(0, ghostGroup);
}

export function toggleShowOriginalPiece(val?: boolean) {
  alterState.showOriginalPiece = val !== undefined ? val : !alterState.showOriginalPiece;
  renderOriginalGhost();
}

/**
 * Rebuilds the altered layer as a fresh copy of the original piece (without helpers or the
 * fabric outline), so an alteration always starts from the unaltered piece.
 */
export function resetAlteredLayer(): { origLayer: paper.Layer | null; alteredLayer: paper.Layer | null } {
  const layers = Engine.paperScope!.project.layers;
  const origLayer = (alterState.originalLayerName && layers.find((l) => l.name === alterState.originalLayerName)) || null;
  const alteredLayer = (alterState.alteredLayerName && layers.find((l) => l.name === alterState.alteredLayerName)) || null;
  if (origLayer && alteredLayer) {
    alteredLayer.removeChildren();
    for (const item of origLayer.children) {
      if (!item.data?.isHelper && item.name !== "fabricBoundary") {
        alteredLayer.addChild(item.clone({ insert: false, deep: true }));
      }
    }
  }
  return { origLayer, alteredLayer };
}

/** Cuts a path at each crossing and returns the pieces. */
export function splitPathAtCrossings(path: paper.Path, crossings: paper.CurveLocation[]): paper.Path[] {
  const pieces: paper.Path[] = [path];
  for (const ix of [...crossings].sort((a, b) => b.offset - a.offset)) {
    const split = path.splitAt(ix.offset);
    if (split) pieces.push(split);
  }
  return pieces;
}

/** The outline of the upper section: its largest path, running from the waist at centre. */
export function getUpperMainOutline(): paper.Path | null {
  const t = alterState.bustTemplate;
  const paths = alterState.upperSectionItems.filter((i): i is paper.Path => i instanceof Engine.paperScope!.Path);
  if (!t || paths.length === 0) return null;
  paths.sort((a, b) => (b.bounds.width * b.bounds.height) - (a.bounds.width * a.bounds.height));
  const mainOutline = paths[0];
  if (!mainOutline.closed && mainOutline.segments.length > 1) {
    const wCenter = t.waistCenter || t.waistSlashStart;
    const d0 = mainOutline.firstSegment.point.getDistance(wCenter);
    const dn = mainOutline.lastSegment.point.getDistance(wCenter);
    if (d0 > dn) mainOutline.reverse();
  }
  return mainOutline;
}
