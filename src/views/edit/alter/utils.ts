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

/** Which side of a piece its centre front (or fold) is on. */
type CentreFrontSide = "left" | "right" | "top" | "bottom";

/** A straight stretch of outline: one or more straight lines in a row, in the same direction. */
interface StraightRun {
  length: number;
  from: paper.Point;
  to: paper.Point;
}

/** The straight stretches of a path's outline. */
function straightRuns(path: paper.Path): StraightRun[] {
  const runs: StraightRun[] = [];
  let run: StraightRun | null = null;
  for (const c of path.curves) {
    const straight = c.isLinear() || (c.handle1.length < 2 && c.handle2.length < 2);
    const dir = c.point2.subtract(c.point1);
    if (!straight || dir.length < 1e-3) {
      run = null;
      continue;
    }
    const sameWay = run && Math.abs(run.to.subtract(run.from).getDirectedAngle(dir)) < 3 && run.to.getDistance(c.point1) < 1;
    if (run && sameWay) {
      run.to = c.point2;
      run.length += c.length;
    } else {
      run = { length: c.length, from: c.point1, to: c.point2 };
      runs.push(run);
    }
  }
  return runs;
}

/**
 * Where a bodice piece's centre front is: the side a "centre front" or "fold" label is nearest,
 * or else the side its longest straight line is on (the centre front is usually the longest
 * straight edge). Up and down only when a level line is clearly the longest.
 */
export function findCentreFrontSide(layer: paper.Layer): CentreFrontSide {
  const paths = layer.getItems({
    match: (i: paper.Item) => !i.data?.isHelper && i.name !== "fabricBoundary" && i.className === "Path",
  }) as paper.Path[];
  let pieceBounds: paper.Rectangle | null = null;
  for (const p of paths) pieceBounds = pieceBounds ? pieceBounds.unite(p.bounds) : p.bounds.clone();
  if (!pieceBounds) return "left";
  const centre = pieceBounds.center;

  const texts = layer.getItems({ match: (i: paper.Item) => i.className === "PointText" });
  for (const t of texts) {
    const content = ((t as paper.PointText).content || "").toLowerCase();
    if (/cent(er|re) front|\bcf\b|fold/.test(content)) {
      if (t.bounds.center.x > centre.x + 5) return "right";
      if (t.bounds.center.x < centre.x - 5) return "left";
    }
  }

  // A straight line counts only if it's at least an inch and a good part of the piece's size: a
  // short one could be anywhere. With none, the template stands upright.
  const minRun = Math.max(96, 0.2 * Math.max(pieceBounds.width, pieceBounds.height));
  const longest: Record<CentreFrontSide, number> = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const p of paths) {
    for (const run of straightRuns(p)) {
      if (run.length < minRun) continue;
      const d = run.to.subtract(run.from);
      const mid = run.from.add(run.to).divide(2);
      const side: CentreFrontSide =
        Math.abs(d.y) >= Math.abs(d.x) ? (mid.x > centre.x ? "right" : "left") : mid.y > centre.y ? "bottom" : "top";
      longest[side] = Math.max(longest[side], run.length);
    }
  }
  const upright = Math.max(longest.left, longest.right);
  const level = Math.max(longest.top, longest.bottom);
  if (level > upright * 1.15) return longest.bottom > longest.top * 1.15 ? "bottom" : "top";
  return longest.right > longest.left * 1.15 ? "right" : "left";
}

/** What floats over the canvas: the rail, the toolbar and the drawer. */
export const OVERLAYS = ".app-rail, .edit-panel-strip, .edit-drawer-slot, .edit-drawer-toggle";

/** At least this much of the canvas, each way, is used for a template, even with menus over it. */
const MIN_CLEAR = 0.7;

/**
 * The part of the canvas clear of the rail, the toolbar and the drawer, in pattern units. Each
 * one is cut off from whichever side loses least (so a toolbar along the top takes the top, not
 * everything beside it), and what's left is never less than most of the canvas, so whatever goes
 * there is big enough to see.
 */
export function clearViewArea(): paper.Rectangle | null {
  const view = Engine.paperScope?.view;
  if (!view || view.bounds.width < 1 || view.bounds.height < 1) return null;
  const canvas = (view.element as HTMLElement | undefined)?.getBoundingClientRect();
  if (!canvas || canvas.width < 1 || canvas.height < 1) return view.bounds.clone();
  let { left, top, right, bottom } = canvas;
  for (const el of document.querySelectorAll<HTMLElement>(OVERLAYS)) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.right <= left || r.left >= right || r.bottom <= top || r.top >= bottom) continue;
    const cuts = [
      { side: "top", keep: (bottom - Math.max(top, r.bottom)) * (right - left) },
      { side: "bottom", keep: (Math.min(bottom, r.top) - top) * (right - left) },
      { side: "left", keep: (right - Math.max(left, r.right)) * (bottom - top) },
      { side: "right", keep: (Math.min(right, r.left) - left) * (bottom - top) },
    ].sort((a, b) => b.keep - a.keep);
    const best = cuts[0].side;
    if (best === "top") top = Math.max(top, r.bottom);
    else if (best === "bottom") bottom = Math.min(bottom, r.top);
    else if (best === "left") left = Math.max(left, r.right);
    else right = Math.min(right, r.left);
  }
  // Never less than most of the canvas: grown about its middle, kept on the canvas.
  const grow = (lo: number, hi: number, min: number, from: number, to: number): [number, number] => {
    if (hi - lo >= min) return [lo, hi];
    const mid = Math.min(Math.max((lo + hi) / 2, from + min / 2), to - min / 2);
    return [mid - min / 2, mid + min / 2];
  };
  [left, right] = grow(left, right, canvas.width * MIN_CLEAR, canvas.left, canvas.right);
  [top, bottom] = grow(top, bottom, canvas.height * MIN_CLEAR, canvas.top, canvas.bottom);
  const toPattern = (x: number, y: number) => view.viewToProject(new Engine.paperScope!.Point(x - canvas.left, y - canvas.top));
  return new Engine.paperScope!.Rectangle(toPattern(left, top), toPattern(right, bottom));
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
