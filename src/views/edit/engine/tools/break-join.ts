/**
 * Breaking the line whose points are shown at the points picked (the toolbar's Break), and joining
 * it to another line, when one of its ends is dragged onto one of that line's. What happens to the
 * lines themselves is in waypoints.ts (breakPath, joinPaths).
 */
import { editedOutline, isHeldLine } from "../clean-up-draft";
import { pushHistory } from "../history";
import { hiddenLayersOn } from "../layers";
import { isShownIn } from "../layout";
import { isSetAside } from "../original-lines";
import { forgetSeamLink } from "../seam";
import { paperScope } from "../state";
import { clearSelectedSegmentsForHandles, closeLine, getSelectedSegmentsForHandles, selectedPathForHandles, setSelectedSegmentForHandles, setSelectedSegmentsForHandles, updatePathHandles } from "./handles";
import { breakPath, getSelectedWaypoints, joinPaths, setSelectedWaypoint, waypointToPoint } from "./waypoints";

/** Whether a line can be broken or joined: not part of a grainline, arrow, stamp or notch, a seam
 * allowance worked out from another line, or an outline a clean-up is about. */
function isPlainLine(path: paper.Path): boolean {
  if (!path.isInserted() || path.name === "fabricBoundary" || editedOutline() || isHeldLine(path) || isSetAside(path)) return false;
  for (let at: paper.Item | null = path; at && at.className !== "Layer"; at = at.parent) {
    const d = at.data ?? {};
    if (d.isHelper || d.isGrainline || d.isArrowGroup || d.isArrowHead || d.isStamp || d.isNotch || d.isSeamAllowance) return false;
  }
  return true;
}

const isEnd = (seg: paper.Segment) => !seg.path.closed && (seg === seg.path.firstSegment || seg === seg.path.lastSegment);

/** Whether Break is there for the points picked, and whether it'd do anything: not at the end of a line. */
export function breakState(): "hidden" | "disabled" | "ready" {
  const path = selectedPathForHandles;
  const picked = getSelectedSegmentsForHandles();
  const waypoints = getSelectedWaypoints();
  if (!path || picked.length + waypoints.length === 0 || !isPlainLine(path)) return "hidden";
  return waypoints.length > 0 || picked.some((seg) => !isEnd(seg)) ? "ready" : "disabled";
}

/** What Break did, to say so: the ends it makes are on each other, so there's nothing to see. */
interface Broken {
  /** It's more than one line now. */
  several: boolean;
  /** It was the line the person set as the piece's cutting line, which it can't be in parts. */
  wasCuttingLine: boolean;
}

/**
 * Breaks the line at every point and waypoint picked, as one step. One point leaves the end of the
 * line there picked, to drag away. Null if there's nowhere to break it.
 */
export function breakAtSelectedNodes(): Broken | null {
  const path = selectedPathForHandles;
  if (!path || breakState() !== "ready") return null;
  // Last first, so making a point of one doesn't move the places of the others.
  const waypoints = [...getSelectedWaypoints()].sort((a, b) => b.curve - a.curve || b.index - a.index);
  const points = [...getSelectedSegmentsForHandles()];
  pushHistory();
  for (const ref of waypoints) {
    const seg = waypointToPoint(ref);
    if (seg) points.push(seg);
  }
  setSelectedWaypoint(null);

  const lines = new Set([path]);
  for (const seg of points.sort((a, b) => a.index - b.index)) {
    // Which line it's on now: breaking at the ones before it can have made it another.
    const rest = seg.path && breakPath(seg.path, seg);
    if (rest) lines.add(rest);
  }
  const several = lines.size > 1;
  const wasCuttingLine = several && !!path.data?.isCuttingLine;
  if (several) letGoOfSeamLine(path);
  for (const line of lines) {
    // Not a rectangle to resize by its corners any more.
    delete line.data.isRectangle;
    if (!several) continue;
    delete line.data.isCuttingLine;
    forgetSeamLink(line);
  }
  if (points.length === 1) setSelectedSegmentForHandles(path.lastSegment);
  else clearSelectedSegmentsForHandles();
  updatePathHandles(path);
  return { several, wasCuttingLine };
}

/** The seam allowance added round a line stays, as a line of its own: there's no one line to work it out from. */
function letGoOfSeamLine(path: paper.Path) {
  const link = path.data?.seamLinkId;
  if (!link) return;
  for (const line of paperScope!.project.getItems({ match: (i: paper.Item) => !!i.data?.isSeamAllowance && i.data.seamLinkId === link })) forgetSeamLink(line);
}

/** The pattern layer (a size, say) a line's on, or null for one drawn in the app, which goes with any. */
function sizeOf(line: paper.Item): string | null {
  if (line.data?.drawn) return null;
  for (let at: paper.Item | null = line; at; at = at.parent) if (typeof at.data?.layer === "string") return at.data.layer;
  return null;
}

/**
 * The end of another line that `end` (an end of an open line) can be joined to: the nearest within
 * `tolerance`, in the same piece. Not another size's, as sizes often meet at a corner.
 */
export function endToJoin(end: paper.Segment, tolerance: number): paper.Segment | null {
  const path = end.path;
  const piece = path?.layer;
  if (!piece || !isEnd(end) || !isPlainLine(path)) return null;
  const at = path.localToGlobal(end.point);
  const size = sizeOf(path);
  const hidden = hiddenLayersOn(piece);
  const lines = piece.getItems({
    match: (i: paper.Item) => {
      if (i === path || i.className !== "Path" || (i as paper.Path).closed || (i as paper.Path).segments.length < 2) return false;
      const other = sizeOf(i);
      return (!size || !other || size === other) && !hidden.has(i.data?.layer) && isShownIn(i, piece) && isPlainLine(i as paper.Path);
    },
  }) as paper.Path[];
  let best: paper.Segment | null = null;
  let nearest = tolerance;
  for (const line of lines) {
    for (const seg of [line.firstSegment, line.lastSegment]) {
      const dist = line.localToGlobal(seg.point).getDistance(at);
      if (dist <= nearest) {
        best = seg;
        nearest = dist;
      }
    }
  }
  return best;
}

/**
 * Joins the line `end` is an end of onto another line's end (see endToJoin), closing the shape if
 * their other ends meet too. Part of a step already (the drag). The line it's joined onto is the
 * one that's left, with its points shown and the one they join at picked.
 */
export function joinToEnd(end: paper.Segment, other: paper.Segment): paper.Path {
  const line = end.path, onto = other.path;
  const group = line.parent;
  const isCuttingLine = !!(line.data?.isCuttingLine || onto.data?.isCuttingLine);
  letGoOfSeamLine(line);
  const joint = joinPaths(onto, other, line, end);
  if (isCuttingLine) onto.data = { ...onto.data, isCuttingLine };
  if (group && group.className !== "Layer" && group.children.length === 0) group.remove();
  setSelectedWaypoint(null);
  setSelectedSegmentsForHandles([joint]);
  updatePathHandles(onto);
  if (onto.firstSegment.point.getDistance(onto.lastSegment.point) < 1) closeLine(onto, false);
  return onto;
}
