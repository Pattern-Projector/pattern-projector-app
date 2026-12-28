import { paperScope, settings, activeFabric, EDIT_ANNOTATION_COLOR, drawnLineWidth, type EditLine } from "./state";
import { parseDistanceToPixels, offsetPath } from "@/lib/math/geometry";
import { pushHistory } from "./history";
import { keepLayer } from "./layers";
import { inkKey } from "./ink";
import { drawNotchMarks, notchPlacement } from "./tools/notch";
import { joinOutlineRing } from "./outline-ring";
import { cutOffsetLoops } from "./offset-loops";
import { isSetAside } from "./original-lines";

interface SeamHooks {
  saveSettings?: () => void;
  getActiveLayer?: () => paper.Layer | null;
}

let seamHooks: SeamHooks = {};

export function setSeamHooks(hooks: SeamHooks) {
  seamHooks = { ...seamHooks, ...hooks };
}

export let activeSeamAllowancePath: paper.Path | null = null;
export let selectedSeamSegmentIndex: number = -1;
let seamSegmentHighlightPath: paper.Item | null = null;

export function clearSeamSegmentHighlight() {
  if (seamSegmentHighlightPath) {
    seamSegmentHighlightPath.remove();
    seamSegmentHighlightPath = null;
  }
}

const SMOOTH_CORNER_COS = Math.cos((25 * Math.PI) / 180);
const MICRO_SEGMENT_LEN = 8;
const MAX_MICRO_CHAIN = 6;
const MAX_MICRO_CHAIN_LEN = 24;
const MICRO_CHORD_COS = Math.cos((45 * Math.PI) / 180);

function curveTangent(curve: paper.Curve, atStart: boolean): paper.Point | null {
  let v: paper.Point;
  if (atStart) {
    if (curve.handle1 && curve.handle1.length > 1e-4) {
      v = curve.handle1;
    } else {
      const t = curve.getTangentAtTime?.(0.01);
      v = t && t.length > 1e-4 ? t : curve.point2.subtract(curve.point1);
    }
  } else {
    if (curve.handle2 && curve.handle2.length > 1e-4) {
      v = curve.handle2.multiply(-1);
    } else {
      const t = curve.getTangentAtTime?.(0.99);
      v = t && t.length > 1e-4 ? t : curve.point2.subtract(curve.point1);
    }
  }
  return v.length > 1e-6 ? v.normalize() : null;
}

/**
 * Returns all curve indices belonging to the same logical side as `curveIdx` (consecutive curves
 * that meet smoothly within 25°, absorbing short micro-segments between close nodes).
 */
export function getSeamSideCurveIndices(path: paper.Path, curveIdx: number): number[] {
  const curves = path.curves;
  const n = curves.length;
  if (curveIdx < 0 || curveIdx >= n) return [];

  const nonDegenerateCount = curves.filter((c) => c.length >= 1e-3).length;
  if (nonDegenerateCount === 0) return [];

  const step = (idx: number, dir: 1 | -1): number => {
    if (path.closed) return (idx + dir + n) % n;
    const next = idx + dir;
    return next >= 0 && next < n ? next : -1;
  };

  let anchor = curveIdx;
  if (curves[anchor].length < 1e-3) {
    // Find nearest non-degenerate curve.
    let found = -1;
    for (let d = 1; d < n; d++) {
      const fwd = step(anchor, 1);
      if (fwd >= 0 && curves[fwd].length >= 1e-3) {
        found = fwd;
        break;
      }
      anchor = fwd >= 0 ? fwd : anchor;
    }
    if (found < 0) {
      for (let i = 0; i < n; i++) {
        if (curves[i].length >= 1e-3) {
          found = i;
          break;
        }
      }
    }
    if (found < 0) return [];
    anchor = found;
  }

  const walkSide = (startIdx: number): number[] => {
    const visited = new Set<number>([startIdx]);

    const walkDir = (dir: 1 | -1): number[] => {
      const collected: number[] = [];
      let curr = startIdx;
      let refIdx = startIdx;

      for (let guard = 0; guard < n; guard++) {
        let next = step(curr, dir);
        // Skip degenerate zero-length curves.
        let degSteps = 0;
        while (next >= 0 && !visited.has(next) && curves[next].length < 1e-3 && degSteps < n) {
          visited.add(next);
          next = step(next, dir);
          degSteps++;
        }
        if (next < 0 || visited.has(next)) break;

        const refTan = curveTangent(curves[refIdx], dir < 0);
        const nextTan = curveTangent(curves[next], dir > 0);
        if (refTan && nextTan && refTan.dot(nextTan) >= SMOOTH_CORNER_COS) {
          visited.add(next);
          collected.push(next);
          curr = next;
          if (curves[next].length >= MICRO_SEGMENT_LEN) refIdx = next;
          continue;
        }

        // If `next` is a micro-segment between close nodes, peek ahead to see if the side continues smoothly.
        if (curves[next].length < MICRO_SEGMENT_LEN && refTan) {
          const bridge: number[] = [];
          let probe = next;
          let totalMicroLen = 0;
          let substantialAfter = -1;
          while (
            probe >= 0 &&
            !visited.has(probe) &&
            !bridge.includes(probe) &&
            bridge.length < MAX_MICRO_CHAIN
          ) {
            if (curves[probe].length < 1e-3) {
              bridge.push(probe);
              probe = step(probe, dir);
              continue;
            }
            if (curves[probe].length < MICRO_SEGMENT_LEN && totalMicroLen + curves[probe].length <= MAX_MICRO_CHAIN_LEN) {
              totalMicroLen += curves[probe].length;
              bridge.push(probe);
              probe = step(probe, dir);
              continue;
            }
            substantialAfter = probe;
            break;
          }

          if (substantialAfter >= 0 && !visited.has(substantialAfter) && !bridge.includes(substantialAfter)) {
            const afterTan = curveTangent(curves[substantialAfter], dir > 0);
            const bridgeStart = dir > 0 ? curves[next].point1 : curves[next].point2;
            const bridgeEnd = dir > 0 ? curves[substantialAfter].point1 : curves[substantialAfter].point2;
            const bridgeVec = bridgeEnd.subtract(bridgeStart);
            const bridgeChordOk = bridgeVec.length < 1e-4 || bridgeVec.normalize().dot(refTan) >= MICRO_CHORD_COS;
            if (afterTan && refTan.dot(afterTan) >= SMOOTH_CORNER_COS && bridgeChordOk) {
              for (const bIdx of bridge) {
                visited.add(bIdx);
                if (curves[bIdx].length >= 1e-3) collected.push(bIdx);
              }
              visited.add(substantialAfter);
              collected.push(substantialAfter);
              curr = substantialAfter;
              refIdx = substantialAfter;
              continue;
            }
          }
        }
        break;
      }
      return collected;
    };

    const forward = walkDir(1);
    const backward = walkDir(-1);
    return [...backward.reverse(), startIdx, ...forward];
  };

  let side = walkSide(anchor);
  if (curves[anchor].length < MICRO_SEGMENT_LEN) {
    // If clicked on a micro-segment, see if an adjacent substantial curve owns it as part of its side.
    for (const dir of [-1, 1] as const) {
      let probe = step(anchor, dir);
      let steps = 0;
      while (probe >= 0 && steps < MAX_MICRO_CHAIN && curves[probe].length < MICRO_SEGMENT_LEN) {
        probe = step(probe, dir);
        steps++;
      }
      if (probe >= 0 && curves[probe].length >= MICRO_SEGMENT_LEN) {
        const subSide = walkSide(probe);
        if (subSide.includes(anchor)) {
          side = subSide;
          break;
        }
      }
    }
  }

  // On a completely smooth closed loop (e.g. circle/oval with no corners), keep per-segment editing.
  if (path.closed && side.length >= nonDegenerateCount && nonDegenerateCount > 1) {
    return [anchor];
  }
  return side;
}

function makeHighlightStroke(curve: paper.Curve): paper.Path {
  const p = new paperScope!.Path();
  p.name = "seamSegmentHighlight";
  p.strokeColor = inkKey(0.6);
  p.strokeWidth = 5;
  p.strokeScaling = false;
  p.strokeCap = "round";
  p.data = { isHelper: true };

  const seg1 = p.add(curve.point1) as paper.Segment;
  if (curve.handle1 && !curve.handle1.isZero()) {
    seg1.handleOut = curve.handle1;
  }
  const seg2 = p.add(curve.point2) as paper.Segment;
  if (curve.handle2 && !curve.handle2.isZero()) {
    seg2.handleIn = curve.handle2;
  }
  return p;
}

function highlightSeamSegment(path: paper.Path | null, segIdx: number) {
  clearSeamSegmentHighlight();
  if (!paperScope || !path || segIdx < 0 || !path.curves[segIdx] || !path.visible) return;

  const indices = getSeamSideCurveIndices(path, segIdx);
  if (indices.length === 0) return;

  if (indices.length === 1) {
    seamSegmentHighlightPath = makeHighlightStroke(path.curves[indices[0]]);
  } else {
    const group = new paperScope.Group();
    group.name = "seamSegmentHighlight";
    group.data = { isHelper: true };
    for (const idx of indices) {
      if (path.curves[idx]) {
        group.addChild(makeHighlightStroke(path.curves[idx]));
      }
    }
    seamSegmentHighlightPath = group;
  }

  if (path.parent && path.parent.className === "Group") {
    path.parent.addChild(seamSegmentHighlightPath);
  } else {
    paperScope.project.activeLayer.addChild(seamSegmentHighlightPath);
  }
}

export function setActiveSeamAllowancePath(p: paper.Path | null, segIdx: number = -1) {
  activeSeamAllowancePath = p;
  selectedSeamSegmentIndex = segIdx;
  if (p && segIdx >= 0) {
    highlightSeamSegment(p, segIdx);
  } else {
    clearSeamSegmentHighlight();
  }
}

export function getOrCreateGroupForPath(path: paper.Path): paper.Group {
  let target: paper.Item = path;
  if (target.parent && target.parent.className === "CompoundPath") {
    target = target.parent;
  }
  if (target.parent && target.parent.className === "Group" && target.parent.name !== "Background" && !target.parent.data?.isGrainline && !target.parent.data?.isStamp) {
    return target.parent as paper.Group;
  }
  const group = new paperScope!.Group();
  if (target.parent) {
    target.parent.addChild(group);
  }
  group.addChild(target);
  return group;
}

export function resolveSeamSourcePath(item: paper.Path): paper.Path {
  if (!paperScope || !item.data?.isSeamAllowance) return item;
  const linkId = item.data.seamLinkId;
  const srcId = item.data.sourcePathId;
  if (linkId) {
    const byLink = paperScope.project.getItem({
      match: (i: paper.Item) => i.className === 'Path' && !i.data?.isSeamAllowance && i.data?.seamLinkId === linkId
    });
    if (byLink) return byLink as paper.Path;
  }
  if (srcId !== undefined) {
    const byId = paperScope.project.getItem({
      match: (i: paper.Item) => i.className === 'Path' && !i.data?.isSeamAllowance && i.id === srcId
    });
    if (byId) return byId as paper.Path;
  }
  // Fallback: look for sibling non-SA path in the same Group
  if (item.parent && item.parent.className === 'Group') {
    const sibling = item.parent.children.find(
      c => c !== item && c.className === 'Path' && !c.data?.isSeamAllowance && !c.data?.isNotch && !c.data?.isHelper
    );
    if (sibling) return sibling as paper.Path;
  }
  return item;
}

/** The cut line of a stitching line with a seam allowance, or null. */
export function cutLineOf(stitch: paper.Path): paper.Path | null {
  const linkId = stitch.data?.seamLinkId;
  if (!linkId) return null;
  return (stitch.parent?.children?.find(
    (c) => c !== stitch && !!c.data?.isSeamAllowance && c.data.seamLinkId === linkId,
  ) as paper.Path | undefined) ?? null;
}

/** Where a notch at `at` sits on `line`: the nearest place on it, facing the same way. */
export function seatNotch(line: paper.Path, at: paper.Point, tangent: paper.Point, inward: paper.Point) {
  const loc = line.getNearestLocation(at);
  const along = loc.tangent.dot(tangent) < 0 ? loc.tangent.multiply(-1) : loc.tangent;
  let across = loc.normal;
  if (across.dot(inward) < 0) across = across.multiply(-1);
  return { at: loc.point, tangent: along, inward: across };
}

/**
 * Moves the notches on any of the `from` lines onto `to`: out to the cut line when a seam
 * allowance is added or changed, and back to the stitching line when it's taken away.
 */
function moveNotches(group: paper.Item | null, from: paper.Path[], to: paper.Path) {
  for (const notch of [...(group?.children ?? [])]) {
    if (!notch.data?.isNotch || notch.className !== "Group") continue;
    const placed = notchPlacement(notch);
    if (!placed) continue;
    // Only notches that sit on this piece's lines.
    if (!from.some((l) => l.getNearestPoint(placed.at).getDistance(placed.at) < 2)) continue;
    const seat = seatNotch(to, placed.at, placed.tangent, placed.inward);
    drawNotchMarks(notch as paper.Group, seat.at, seat.tangent, seat.inward, placed.count);
  }
}

/** A path's curves as lines (with their control points), in pattern coordinates, along with their curve indices. */
function pathToEditLinesWithIndices(path: paper.Path): { lines: EditLine[]; curveIndices: number[] } {
  const lines: EditLine[] = [];
  const curveIndices: number[] = [];
  for (let i = 0; i < path.curves.length; i++) {
    const c = path.curves[i];
    if (c.length < 1e-3) continue;
    const p1 = path.localToGlobal(c.point1);
    const p2 = path.localToGlobal(c.point2);
    const l: EditLine = { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
    const hasHandle1 = c.handle1 && !c.handle1.isZero() && c.handle1.length > 0.5;
    const hasHandle2 = c.handle2 && !c.handle2.isZero() && c.handle2.length > 0.5;
    if (hasHandle1 || hasHandle2) {
      const h1 = path.localToGlobal(c.point1.add(c.handle1));
      const h2 = path.localToGlobal(c.point2.add(c.handle2));
      l.cx1 = h1.x;
      l.cy1 = h1.y;
      l.cx2 = h2.x;
      l.cy2 = h2.y;
    }
    lines.push(l);
    curveIndices.push(i);
  }
  return { lines, curveIndices };
}

/** A path's curves as lines (with their control points), in pattern coordinates, for offsetting. */
export function pathToEditLines(path: paper.Path): EditLine[] {
  return pathToEditLinesWithIndices(path).lines;
}

/** Lines (from offsetting) back into a path, through `toLocal` (pattern coordinates by default). */
export function editLinesToPath(
  lines: EditLine[],
  isClosed: boolean,
  toLocal: (x: number, y: number) => paper.Point = (x, y) => new paperScope!.Point(x, y),
): paper.Path {
  const path = new paperScope!.Path();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const p1 = toLocal(l.x1, l.y1);
    const p2 = toLocal(l.x2, l.y2);
    if (i === 0) path.add(p1);
    const curved = l.cx1 !== undefined && l.cx2 !== undefined;
    if (i === lines.length - 1 && isClosed) {
      if (curved) {
        path.lastSegment.handleOut = toLocal(l.cx1!, l.cy1!).subtract(p1);
        path.segments[0].handleIn = toLocal(l.cx2!, l.cy2!).subtract(path.segments[0].point);
      }
      path.closed = true;
    } else if (curved) {
      path.lastSegment.handleOut = toLocal(l.cx1!, l.cy1!).subtract(p1);
      const next = path.add(p2) as paper.Segment;
      next.handleIn = toLocal(l.cx2!, l.cy2!).subtract(p2);
    } else {
      path.add(p2);
    }
  }
  if (!isClosed) path.closed = false;
  return path;
}

export function applySeamAllowanceToPath(targetPath: paper.Path | paper.CompoundPath, segmentOverrides?: Record<number, number>): paper.Path | null {
  if (!paperScope || !targetPath) return null;
  if (targetPath.data?.isCenterLine || targetPath.data?.isMirrorLine) return null;

  let actualPath: paper.Path;
  if (targetPath instanceof paperScope.CompoundPath) {
    if (targetPath.children.length === 0) return null;
    actualPath = targetPath.children[0] as paper.Path;
  } else {
    actualPath = targetPath as paper.Path;
  }

  if (actualPath.data?.isCenterLine || actualPath.data?.isMirrorLine) return null;

  if (actualPath.data?.isSeamAllowance) {
    actualPath = resolveSeamSourcePath(actualPath);
    if (actualPath.data?.isSeamAllowance) return null;
  }

  // A piece drawn as several lines end to end (a tiled PDF's pages): allowance goes all round it.
  if (!actualPath.closed && !actualPath.data?.seamLinkId) {
    actualPath = joinOutlineRing(actualPath) ?? actualPath;
  }

  const seamLinkId = actualPath.data?.seamLinkId || ('sa_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7));

  const existingOverrides: Record<number, number> = segmentOverrides || actualPath.data?.segmentOverrides || {};

  const existingSAs = paperScope.project.getItems({
    match: (i: paper.Item) =>
      !!i.data?.isSeamAllowance &&
      (
        (seamLinkId && i.data?.seamLinkId === seamLinkId) ||
        i.data?.sourcePathId === actualPath.id ||
        (actualPath.parent && actualPath.parent.className === 'Group' && i.parent === actualPath.parent)
      )
  });
  // Kept to find the notches that were on them.
  const oldCutLines = existingSAs.filter((sa): sa is paper.Path => sa.className === "Path");
  existingSAs.forEach(sa => sa.remove());

  let distStr = (settings.seamAllowanceDistance || "0.5").trim();
  if (!/[a-zA-Z]$/.test(distStr)) {
    distStr += (settings.seamAllowanceUnit || "in");
  }
  const defaultDistPx = parseDistanceToPixels(distStr, activeFabric());

  let isClosed = actualPath.closed;
  if (!isClosed && actualPath.segments.length > 2) {
    if (actualPath.firstSegment.point.getDistance(actualPath.lastSegment.point) < 2) {
      isClosed = true;
    }
  }

  const { lines: editLines, curveIndices } = pathToEditLinesWithIndices(actualPath);
  if (editLines.length === 0) return null;

  // Taking allowance off: the line drawn is the cut line, and the line made sits inside it.
  const sign = seamDirectionOf(actualPath) === "remove" ? -1 : 1;
  const distancesPx: number[] = editLines.map((_, i) => {
    const curveIdx = curveIndices[i];
    if (existingOverrides[curveIdx] !== undefined) {
      const segVal = existingOverrides[curveIdx];
      let sStr = String(segVal).trim();
      if (!/[a-zA-Z]$/.test(sStr)) {
        sStr += (settings.seamAllowanceUnit || "in");
      }
      return sign * parseDistanceToPixels(sStr, activeFabric());
    }
    return sign * defaultDistPx;
  });

  // A closed line's loops are cut off below, so curved sides can cross at a corner and be cut there.
  const newEditLines = offsetPath(editLines, distancesPx, isClosed, { crossAtCurvedInnerCorners: isClosed });
  if (!newEditLines || newEditLines.length === 0) return null;

  let targetParent: paper.Item = actualPath.parent || paperScope.project.activeLayer;
  if (targetParent.className === 'CompoundPath' && targetParent.parent) {
    targetParent = targetParent.parent;
  }

  const localPt = (gx: number, gy: number) =>
    targetParent.globalToLocal ? targetParent.globalToLocal(new paperScope!.Point(gx, gy)) : new paperScope!.Point(gx, gy);

  const saPath = editLinesToPath(newEditLines, isClosed, localPt);
  // Where sides cross (at a dart's tip, say), they meet in a point instead of running on.
  if (isClosed) cutOffsetLoops(saPath);

  saPath.strokeColor = new paperScope.Color(EDIT_ANNOTATION_COLOR);
  saPath.strokeScaling = false;
  saPath.data = { isSeamAllowance: true, sourcePathId: actualPath.id, seamLinkId, drawn: true };
  saPath.strokeWidth = drawnLineWidth(settings.zoom);
  keepLayer(actualPath, saPath);

  const pathGroup = getOrCreateGroupForPath(actualPath);
  pathGroup.addChild(saPath);
  moveNotches(pathGroup, [actualPath, ...oldCutLines], saPath);

  actualPath.data = {
    ...(actualPath.data || {}),
    seamAllowancePathId: saPath.id,
    seamLinkId,
    segmentOverrides: existingOverrides
  };

  activeSeamAllowancePath = actualPath;
  return saPath;
}

/** Whether the line drawn for a piece (not its seam allowance line) is hidden. */
export function drawnLineHidden(path: paper.Item | null): boolean {
  return !!path?.data?.seamHidden;
}

/** Hides or shows the line drawn for the piece picked, leaving its seam allowance line. */
export function toggleDrawnLineHidden() {
  const path = activeSeamAllowancePath;
  if (!path) return;
  pushHistory();
  const hidden = !drawnLineHidden(path);
  path.data = { ...(path.data || {}), seamHidden: hidden };
  path.visible = !hidden;
  // paper.js draws what's picked even when it's hidden, so a hidden line mustn't stay picked.
  path.selected = !hidden;
  path.curves.forEach((c) => (c.selected = false));
  setActiveSeamAllowancePath(path, selectedSeamSegmentIndex);
  seamHooks.saveSettings?.();
}

/** After a pattern is opened: lines hidden when it was saved are hidden again (a saved file doesn't keep that). */
export function restoreHiddenDrawnLines(root: paper.Item) {
  for (const path of root.getItems({ match: (i: paper.Item) => !!i.data?.seamHidden && !!i.data?.seamLinkId })) {
    path.visible = false;
  }
}

/** Makes a line of a seam allowance, or the line it's worked out from, a plain line that shows. */
export function forgetSeamLink(path: paper.Item) {
  if (path.data?.seamHidden) path.visible = true;
  for (const key of ["isSeamAllowance", "sourcePathId", "seamAllowancePathId", "seamLinkId", "segmentOverrides", "seamDirection", "seamHidden", "seamFromSplit"]) {
    delete path.data[key];
  }
}

/**
 * Lets go of the line the allowance made: it stays on the piece as a line of its own, and the
 * allowance is no longer worked out from the piece's line.
 */
export function detachSeamLine(): boolean {
  const path = activeSeamAllowancePath;
  const line = path ? cutLineOf(path) : null;
  if (!path || !line) return false;
  pushHistory();
  path.visible = true;
  forgetSeamLink(line);
  forgetSeamLink(path);
  clearSeamSegmentHighlight();
  activeSeamAllowancePath = null;
  selectedSeamSegmentIndex = -1;
  seamHooks.saveSettings?.();
  return true;
}

/** Letters A, B, C… (then AA, AB…) for a piece's sides, counted from 0. */
export function seamSideLetter(index: number): string {
  let n = index;
  let label = "";
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

/** Each of a piece's sides, in order round it: its letter, and the curves it runs over. */
export function seamSides(path: paper.Path): { letter: string; curves: number[] }[] {
  const seen = new Set<number>();
  const sides: number[][] = [];
  for (let i = 0; i < path.curves.length; i++) {
    const side = getSeamSideCurveIndices(path, i);
    if (side.length === 0 || seen.has(Math.min(...side))) continue;
    seen.add(Math.min(...side));
    sides.push(side);
  }
  sides.sort((a, b) => Math.min(...a) - Math.min(...b));
  return sides.map((curves, i) => ({ letter: seamSideLetter(i), curves }));
}

/** Whether a piece's seam allowance is added outside its line, or taken off inside it. */
export type SeamDirection = "add" | "remove";

export function seamDirectionOf(path: paper.Item | null): SeamDirection {
  return path?.data?.seamDirection === "remove" ? "remove" : "add";
}

/** Changes the piece picked between adding allowance outside its line and taking it off inside. */
export function setSeamDirection(direction: SeamDirection) {
  const path = activeSeamAllowancePath;
  if (!path || seamDirectionOf(path) === direction) return;
  pushHistory();
  path.data = { ...(path.data || {}), seamDirection: direction };
  const side = selectedSeamSegmentIndex;
  applySeamAllowanceToPath(path, path.data?.segmentOverrides || {});
  setActiveSeamAllowancePath(path, side);
  seamHooks.saveSettings?.();
}

/** Which side (0 for the first) a curve is on, counting the piece's sides in order round it. */
export function seamSideNumber(path: paper.Path, curveIdx: number): number {
  return seamSides(path).findIndex((side) => side.curves.includes(curveIdx));
}

export function updateSelectedSeamAllowanceSegment(distanceVal: number | string) {
  if (!activeSeamAllowancePath) return;
  const num = typeof distanceVal === "string" ? parseFloat(distanceVal) : distanceVal;
  if (isNaN(num)) return;

  pushHistory();
  const overrides = { ...(activeSeamAllowancePath.data?.segmentOverrides || {}) };
  if (selectedSeamSegmentIndex >= 0) {
    const sideIndices = getSeamSideCurveIndices(activeSeamAllowancePath, selectedSeamSegmentIndex);
    for (const idx of sideIndices.length > 0 ? sideIndices : [selectedSeamSegmentIndex]) {
      overrides[idx] = num;
    }
  } else {
    for (let i = 0; i < activeSeamAllowancePath.curves.length; i++) {
      delete overrides[i];
    }
  }
  const currentSeg = selectedSeamSegmentIndex;
  applySeamAllowanceToPath(activeSeamAllowancePath, overrides);
  if (currentSeg >= 0) {
    highlightSeamSegment(activeSeamAllowancePath, currentSeg);
  }
  seamHooks.saveSettings?.();
}

/** Whether a side of the piece picked is picked or has an allowance of its own: what resetting would undo. */
export function seamSidesDiffer(): boolean {
  if (!activeSeamAllowancePath) return false;
  return selectedSeamSegmentIndex >= 0 || Object.keys(activeSeamAllowancePath.data?.segmentOverrides || {}).length > 0;
}

/** Gives every side of the piece picked the same allowance again, and goes back to changing them together. */
export function linkSeamSides() {
  const path = activeSeamAllowancePath;
  if (!path) return;
  pushHistory();
  applySeamAllowanceToPath(path, {});
  setActiveSeamAllowancePath(path, -1);
  seamHooks.saveSettings?.();
}

export function applySeamAllowanceToSelection(): boolean {
  if (!paperScope) return false;
  let targetPath: paper.Path | null = activeSeamAllowancePath;
  if (!targetPath) {
    for (const item of paperScope.project.selectedItems) {
      if (
        (item.className === 'Path' || item.className === 'CompoundPath') &&
        !item.data?.isGrainline &&
        !item.data?.isNotch &&
        !item.data?.isCenterLine &&
        !item.data?.isMirrorLine &&
        !item.data?.isHelper &&
        !item.data?.isSeamAllowance
      ) {
        if (item.className === 'CompoundPath' && (item as paper.CompoundPath).children.length > 0) {
          targetPath = (item as paper.CompoundPath).children[0] as paper.Path;
        } else if (item.className === 'Path') {
          targetPath = item as paper.Path;
        }
        break;
      }
    }
  }
  if (!targetPath && seamHooks.getActiveLayer) {
    const activeLayer = seamHooks.getActiveLayer();
    if (activeLayer) {
      const piece = activeLayer.getItems({
        match: (item: paper.Item) =>
          (item.className === 'Path' || item.className === 'CompoundPath') &&
          item.name !== 'fabricBoundary' &&
          !item.data?.isGrainline &&
          !item.data?.isNotch &&
          !item.data?.isCenterLine &&
          !item.data?.isMirrorLine &&
          !item.data?.isHelper &&
          !isSetAside(item) &&
          !item.data?.isSeamAllowance
      })[0];
      if (piece) {
        targetPath = piece.className === 'CompoundPath' ? (piece as paper.CompoundPath).children[0] as paper.Path : piece as paper.Path;
      }
    }
  }
  if (targetPath) {
    pushHistory();
    applySeamAllowanceToPath(targetPath);
    seamHooks.saveSettings?.();
    return true;
  }
  return false;
}

export function deleteActiveSeamAllowance(): boolean {
  if (!paperScope || !activeSeamAllowancePath) return false;

  pushHistory();
  const linkId = activeSeamAllowancePath.data?.seamLinkId;
  // Notches go back to the stitching line, before the cut line goes.
  const cutLine = cutLineOf(activeSeamAllowancePath);
  if (cutLine) moveNotches(activeSeamAllowancePath.parent, [cutLine], activeSeamAllowancePath);

  if (activeSeamAllowancePath.data?.seamAllowancePathId) {
    const existing = paperScope.project.getItem({
      match: (item: paper.Item) => item.id === activeSeamAllowancePath!.data.seamAllowancePathId
    });
    if (existing) existing.remove();
  }

  const bySource = paperScope.project.getItems({
    match: (item: paper.Item) =>
      !!item.data?.isSeamAllowance &&
      (
        (linkId && item.data?.seamLinkId === linkId) ||
        item.data?.sourcePathId === activeSeamAllowancePath!.id ||
        (activeSeamAllowancePath!.parent && activeSeamAllowancePath!.parent.className === 'Group' && item.parent === activeSeamAllowancePath!.parent)
      )
  });
  bySource.forEach(item => item.remove());

  delete activeSeamAllowancePath.data.seamAllowancePathId;
  delete activeSeamAllowancePath.data.seamLinkId;
  delete activeSeamAllowancePath.data.segmentOverrides;
  delete activeSeamAllowancePath.data.seamDirection;
  delete activeSeamAllowancePath.data.seamHidden;
  activeSeamAllowancePath.visible = true;

  clearSeamSegmentHighlight();
  activeSeamAllowancePath = null;
  selectedSeamSegmentIndex = -1;
  seamHooks.saveSettings?.();
  return true;
}

/**
 * How far along each side (by length) its gap to the cut line is measured: its middle, not its
 * ends, which are nearer the sides next to them (a side with no allowance, say) than the cut line.
 */
const GAP_SAMPLES = [0.25, 0.33, 0.42, 0.5, 0.58, 0.67, 0.75];

/**
 * How far each side of a stitching line is from the printed cut line, in pixels: 0 where they run
 * together (a fold, a dart), null where the gap isn't steady (a dart drawn only on the stitching
 * line). Sides as `pathToEditLines` gives them, which is how seam allowance numbers its sides.
 */
function measureSideGaps(stitch: paper.Path, cut: paper.Path): { gap: number | null; length: number }[] {
  const out: { gap: number | null; length: number }[] = [];
  for (const c of stitch.curves) {
    if (c.length < 1e-3) continue;
    const gaps = GAP_SAMPLES.map((t) => {
      const p = stitch.localToGlobal(c.getPointAt(c.length * t));
      return cut.localToGlobal(cut.getNearestPoint(cut.globalToLocal(p))).getDistance(p);
    }).sort((a, b) => a - b);
    const middle = gaps[Math.floor(gaps.length / 2)];
    const steady = gaps[gaps.length - 1] - gaps[0] <= Math.max(4, middle * 0.25);
    out.push({ gap: middle <= 2 ? 0 : steady ? middle : null, length: c.length });
  }
  return out;
}

/**
 * Makes a printed cut line the seam allowance of the stitching line inside it: each side gets the
 * gap measured to the cut line, rounded to 1/16 in (or 1 mm), and the cut line stays as printed
 * until the allowance is changed. With `setDefault`, the most common gap becomes the pattern's
 * seam allowance, so most sides don't need their own.
 */
export function adoptPrintedSeamAllowance(stitch: paper.Path, cut: paper.Path, setDefault: boolean): void {
  if (!paperScope) return;
  const unit = settings.seamAllowanceUnit === "cm" ? "cm" : "in";
  const pxPerUnit = parseDistanceToPixels(`1${unit}`, activeFabric());
  const step = unit === "cm" ? 10 : 16;
  const round = (px: number) => Math.round((px / pxPerUnit) * step) / step;
  const sides = measureSideGaps(stitch, cut).map((s) => ({ ...s, width: s.gap === null ? null : round(s.gap) }));

  // The width most of the outline has.
  const byWidth = new Map<number, number>();
  for (const s of sides) if (s.width) byWidth.set(s.width, (byWidth.get(s.width) ?? 0) + s.length);
  const common = [...byWidth].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (common === undefined) return;
  if (setDefault) settings.seamAllowanceDistance = String(common);
  const fallback = parseFloat(settings.seamAllowanceDistance) || common;

  const segmentOverrides: Record<number, number> = {};
  sides.forEach((s, i) => {
    const width = s.width ?? common;
    if (Math.abs(width - fallback) > 1e-6) segmentOverrides[i] = width;
  });

  const seamLinkId = "sa_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7);
  const group = getOrCreateGroupForPath(stitch);
  group.data = { ...group.data, madeBySplit: true };
  group.addChild(cut);
  stitch.data = { ...stitch.data, seamLinkId, segmentOverrides, seamAllowancePathId: cut.id, seamFromSplit: true };
  cut.data = { ...cut.data, isSeamAllowance: true, sourcePathId: stitch.id, seamLinkId, seamFromSplit: true };
}

/** Takes back `adoptPrintedSeamAllowance`: the two lines are plain lines again. */
export function forgetPrintedSeamAllowance(path: paper.Item): void {
  if (!path.data?.seamFromSplit) return;
  for (const key of ["seamFromSplit", "isSeamAllowance", "sourcePathId", "seamLinkId", "segmentOverrides", "seamAllowancePathId"]) {
    delete path.data[key];
  }
}
