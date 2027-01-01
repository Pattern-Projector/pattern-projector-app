import { paperScope, settings, activeFabric, layoutCopies, type FabricUnit, type GrainlineArrowMode } from "./state";
import { historyStamp, pushHistory } from "./history";
import { partMemo } from "./pattern-snapshot";
import { silhouetteOf } from "./layout-silhouette";
import type { CutRow, Fabric } from "@/lib/cutting";
import { isSetAside } from "./original-lines";
import { isPaperColor } from "./paper-color";

interface LayoutHooks {
  /** How a piece is cut from the fabric being laid out (null: not at all), and its fold line (layout-copies.ts, which uses this module). */
  getCutRow?: (layer: paper.Layer, fabricId?: string) => CutRow | null;
  getFoldEdge?: (layer: paper.Group) => { a: paper.Point; b: paper.Point } | null;
  saveSettings?: () => void;
  getSelectedLayers?: () => paper.Layer[];
  isLayerVisible?: (layer: paper.Layer | null | undefined) => boolean;
  syncGrainlineDataInItem?: (item: paper.Item) => void;
  /** Makes the copies the pieces need before they're fitted (layout-copies.ts). */
  startLayingOut?: () => void;
}

let layoutHooks: LayoutHooks = {};

export function setLayoutHooks(hooks: LayoutHooks) {
  layoutHooks = { ...layoutHooks, ...hooks };
}

interface LayerGrainInfo {
  glGroup: paper.Group | null;
  arrows: GrainlineArrowMode;
  oneWayVector: paper.Point | null;
  axisAngle: number | null;
}

/**
 * A point kept in an item's data, as a paper.Point: a saved pattern opens with it as a list
 * (`["Point", x, y]`), not a point.
 */
export function savedPoint(value: paper.Point | [string, number, number] | undefined): paper.Point | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? new paperScope!.Point(value[1], value[2]) : value;
}

/**
 * A grainline's own line. A saved pattern can open with it in a group inside the grainline, among its arrows: then it's the
 * one as long as the grainline's kept ends are apart. Those ends aren't moved with a copy, so its line is what says which way it runs.
 */
function grainlineLine(grain: paper.Item): paper.Path | null {
  const isLine = (i: paper.Item) => i.className === "Path" && (i as paper.Path).segments.length >= 2;
  const own = grain.children?.find((c) => c.className === "Path");
  if (own) return isLine(own) ? (own as paper.Path) : null;
  const lines = grain.getItems({ match: (i: paper.Item) => isLine(i) && !i.data?.isArrowHead && !i.data?.isHelper }) as paper.Path[];
  const start = savedPoint(grain.data?.startPt);
  const end = savedPoint(grain.data?.endPt);
  if (!start || !end) return lines[0] ?? null;
  const length = start.getDistance(end);
  const off = (l: paper.Path) => Math.abs(l.firstSegment.point.getDistance(l.lastSegment.point) - length);
  const nearest = lines.reduce<paper.Path | null>((best, l) => (!best || off(l) < off(best) - 1e-6 ? l : best), null);
  return nearest && off(nearest) <= Math.max(1, length * 0.01) ? nearest : null;
}

export function getLayerGrainInfo(layer: paper.Group): LayerGrainInfo {
  if (!paperScope) return { glGroup: null, arrows: "both", oneWayVector: null, axisAngle: null };

  const all = layer.getItems({
    match: (i: paper.Item) => !!i.data?.isGrainline
  }) as paper.Group[];
  // One that's showing, before one on a layer that's turned off.
  const showing = all.filter((g) => isShownIn(g, layer));
  const gls = showing.length > 0 ? showing : all;

  const singleArrowItems = layer.getItems({
    match: (i: paper.Item) => i.data?.grainlineArrows === "start" || i.data?.grainlineArrows === "end"
  }) as paper.Group[];

  if (gls.length === 0 && singleArrowItems.length === 0) {
    return { glGroup: null, arrows: "both", oneWayVector: null, axisAngle: null };
  }

  const primaryGl = gls.find(g => g.data?.grainlineArrows === "start" || g.data?.grainlineArrows === "end") || gls[0] || singleArrowItems[0];
  const line = grainlineLine(primaryGl);
  const startPt: paper.Point | undefined = line ? line.firstSegment.point : savedPoint(primaryGl.data?.startPt);
  const endPt: paper.Point | undefined = line ? line.lastSegment.point : savedPoint(primaryGl.data?.endPt);

  if (!startPt || !endPt) {
    return { glGroup: primaryGl, arrows: "both", oneWayVector: null, axisAngle: null };
  }

  primaryGl.data.startPt = startPt.clone();
  primaryGl.data.endPt = endPt.clone();

  const arrows: GrainlineArrowMode = primaryGl.data?.grainlineArrows || "both";
  const dir = endPt.subtract(startPt);

  let oneWayVector: paper.Point | null = null;
  const oneWayItem = singleArrowItems[0] || ((arrows === "start" || arrows === "end") ? primaryGl : null);
  if (oneWayItem) {
    const owLine = grainlineLine(oneWayItem);
    const sPt: paper.Point | undefined = owLine ? owLine.firstSegment.point : savedPoint(oneWayItem.data?.startPt);
    const ePt: paper.Point | undefined = owLine ? owLine.lastSegment.point : savedPoint(oneWayItem.data?.endPt);
    if (sPt && ePt) {
      oneWayVector = oneWayItem.data?.grainlineArrows === "start" ? sPt.subtract(ePt) : ePt.subtract(sPt);
    }
  }

  return {
    glGroup: primaryGl,
    arrows: oneWayVector ? (oneWayItem?.data?.grainlineArrows || arrows) : arrows,
    oneWayVector,
    axisAngle: dir.angle
  };
}

export function rotateLayerItems(layer: paper.Group, angleDeg: number, pivot?: paper.Point) {
  if (!paperScope || Math.abs(angleDeg) < 1e-4) return;
  const realChildren = layer.children.filter(c => c.name !== 'fabricBoundary' && !c.data?.isHelper);
  if (realChildren.length === 0) return;

  let center = pivot;
  if (!center) {
    let bounds = realChildren[0].bounds.clone();
    for (let i = 1; i < realChildren.length; i++) {
      bounds = bounds.unite(realChildren[i].bounds);
    }
    center = bounds.center;
  }

  realChildren.forEach(child => {
    child.rotate(angleDeg, center!);
    layoutHooks.syncGrainlineDataInItem?.(child);
  });
}

export function translateLayerItems(layer: paper.Group, delta: paper.Point) {
  if (!paperScope || (Math.abs(delta.x) < 1e-4 && Math.abs(delta.y) < 1e-4)) return;
  const realChildren = layer.children.filter(c => c.name !== 'fabricBoundary' && !c.data?.isHelper);
  realChildren.forEach(child => {
    child.translate(delta);
    layoutHooks.syncGrainlineDataInItem?.(child);
  });
}

function isInGrainline(item: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur && cur.className !== "Layer"; cur = cur.parent) {
    if (cur.data?.isGrainline) return true;
  }
  return false;
}

/**
 * A piece's shapes, as paths: its paths, and its shapes (an SVG <rect> or <ellipse> comes in as
 * a Shape: `path` is a stand-in for it, not in the project). Not the lines of a grainline (its
 * arrowheads aren't the piece's shape) or what's only on screen.
 */
export function getPieceShapes(root: paper.Item): { item: paper.Item; path: paper.PathItem }[] {
  const items = root.getItems({
    match: (item: paper.Item) =>
      (item.className === "Path" || item.className === "CompoundPath" || item.className === "Shape") &&
      item.name !== "fabricBoundary" &&
      !item.data?.isHelper &&
      !isSetAside(item) &&
      !isInGrainline(item),
  });
  return items.map((item) => ({ item, path: item.className === "Shape" ? shapeAsPath(item as paper.Shape) : (item as paper.PathItem) }));
}

/** Closed, or as good as: its ends meet (an outline drawn without closing it), unlike a bracket. */
function isShut(path: paper.Path): boolean {
  if (path.closed) return true;
  if (path.segments.length < 3 || Math.abs(path.area || 0) <= 100) return false;
  return path.firstSegment.point.getDistance(path.lastSegment.point) <= Math.max(12, path.length * 0.05);
}

/**
 * Lines with the longest first. Ones as long as each other (a piece's two halves) stay in the order they're drawn in:
 * their lengths differ by a hair that changes as the piece is moved, and its outline would change with it.
 */
function longestFirst(lines: paper.Path[]): paper.Path[] {
  // Lengths are often whole or half units, so what's added keeps them clear of where rounding goes up or down.
  const about = lines.map((line) => ({ line, length: Math.round(line.length * 10 + 0.137) }));
  return about.sort((a, b) => b.length - a.length).map(({ line }) => line);
}

/** Open lines joined where their ends meet, longest first: a piece drawn as separate lines. */
function joinLines(lines: paper.Path[]): paper.Path[] {
  const left = longestFirst(lines).map((l) => l.clone({ insert: false }) as paper.Path);
  const joined: paper.Path[] = [];
  while (left.length > 0) {
    const chain = left.shift()!;
    const reach = Math.max(20, chain.length * 0.02);
    for (let i = 0; i < left.length; i++) {
      const ends = [chain.firstSegment.point, chain.lastSegment.point];
      const other = left[i];
      if (ends.some((e) => e.getDistance(other.firstSegment.point) <= reach || e.getDistance(other.lastSegment.point) <= reach)) {
        chain.join(left.splice(i, 1)[0], reach);
        i = -1;
      }
    }
    joined.push(chain);
  }
  return joined;
}

/** The most open lines an outline is put together from: trying every pair of more is slow. */
const MOST_LINES = 200;

/**
 * The longest open lines, each once: a piece can have hundreds of little ones (its letters), and lines drawn over again for
 * another size, which would join back on themselves.
 */
function longestOnce(lines: paper.Path[]): paper.Path[] {
  const kept: paper.Path[] = [];
  for (const line of longestFirst(lines)) {
    const [from, to] = [line.firstSegment.point, line.lastSegment.point];
    const isAgain = kept.some((k) => {
      if (Math.abs(k.length - line.length) > 0.5) return false;
      const [a, b] = [k.firstSegment.point, k.lastSegment.point];
      const sameEnds = (a.isClose(from, 0.5) && b.isClose(to, 0.5)) || (a.isClose(to, 0.5) && b.isClose(from, 0.5));
      return sameEnds && k.getPointAt(k.length / 2).isClose(line.getPointAt(line.length / 2), 0.5);
    });
    if (!isAgain) kept.push(line);
    if (kept.length >= MOST_LINES) break;
  }
  return kept;
}

/** How near a line's end must be to a shape, or to another line's end, to meet it. */
const MEET_REACH = 20;

/** The two ways round a closed path from the point nearest `from` to the point nearest `to`, each as a line from one to the other. */
function waysRound(shape: paper.Path, from: paper.Point, to: paper.Point): paper.Path[] {
  const length = shape.length;
  const a = shape.getOffsetOf(shape.getNearestPoint(from));
  const b = shape.getOffsetOf(shape.getNearestPoint(to));
  if (a === null || b === null || length <= 0) return [];
  const forward = shape.clone({ insert: false }) as paper.Path;
  forward.splitAt(a);
  const back = forward.splitAt((b - a + length) % length);
  const ways = [forward];
  if (back) {
    // The other way: from the end back round to the start, turned to go from `from` to `to`.
    back.reverse();
    ways.push(back);
  }
  return ways.filter((w) => w.segments.length >= 2);
}

/** One closed path through the given lines in turn, each going on from the end of the one before. */
function closeThrough(lines: paper.Path[]): paper.Path {
  const path = new paperScope!.Path({ insert: false, closed: true });
  for (const line of lines) path.addSegments(line.segments.map((seg) => seg.clone()));
  return path;
}

/**
 * Of the regions two lines could close off, the one between them: the smallest that has the
 * point halfway between the lines inside it (a region that crosses itself can look smaller).
 */
function between(regions: paper.Path[], middle: paper.Point): paper.Path | null {
  const real = regions.filter((r) => Math.abs(r.area) > 1);
  const inside = real.filter((r) => r.contains(middle));
  const pick = inside.length ? inside : real;
  return pick.length ? pick.reduce((a, b) => (Math.abs(b.area) < Math.abs(a.area) ? b : a)) : null;
}

/**
 * Whether shapes united still go round all the ones they were made from. Uniting two that share an edge can lose one or
 * both, in some places on the fabric and not in others.
 */
function goesRoundAll(united: paper.Path[], from: paper.Path[]): boolean {
  if (united.length === 0) return false;
  const all = united.reduce((box, path) => box.unite(path.bounds), united[0].bounds).expand(2);
  return from.every((path) => all.contains(path.bounds));
}

/**
 * Closed shapes joined into one by lines: two shapes with two lines across between them (a piece
 * traced in parts). The lines and the bits of the shapes between their ends close off a region,
 * the smallest they can, and it's united with the shapes. Other lines are left as they were.
 */
function bridgeShapes(shut: { item: paper.Item | null; path: paper.Path }[], open: paper.Path[]): { shut: { item: paper.Item | null; path: paper.Path }[]; open: paper.Path[] } {
  if (shut.length === 0 || open.length === 0) return { shut, open };
  // Each shape's box, wider by the reach: a point outside it can't be near the shape, which saves
  // looking along the shape (a piece has hundreds, the letters of its text among them).
  const reachBoxes = shut.map(({ path }) => path.bounds.expand(MEET_REACH * 2));
  const touching = (pt: paper.Point) => {
    let best = -1;
    let bestDist = MEET_REACH;
    shut.forEach(({ path }, i) => {
      if (!reachBoxes[i].contains(pt)) return;
      const d = path.getNearestPoint(pt).getDistance(pt);
      // As near to one as to another, by the edge they share (a label on the fold): always the first, not whichever rounding makes nearer.
      if (best < 0 ? d <= bestDist : d < bestDist - 0.01) {
        best = i;
        bestDist = d;
      }
    });
    return best;
  };
  const leftover: paper.Path[] = [];
  /** Lines from one shape to another, by the pair, each going from the first of the pair. */
  const across = new Map<string, paper.Path[]>();
  const patches: { shapes: [number, number]; region: paper.Path }[] = [];
  for (const chain of joinLines(open)) {
    const from = touching(chain.firstSegment.point);
    const to = touching(chain.lastSegment.point);
    // A line out from a shape and back to it is left alone: it's as likely a "place on fold" bracket as part of the piece.
    if (from < 0 || to < 0 || from === to) {
      leftover.push(chain);
    } else {
      const [x, y] = from < to ? [from, to] : [to, from];
      const key = `${x}:${y}`;
      if (from !== x) chain.reverse();
      across.set(key, [...(across.get(key) ?? []), chain]);
    }
  }
  for (const [key, lines] of across) {
    const [x, y] = key.split(":").map(Number);
    if (lines.length < 2) {
      leftover.push(...lines);
      continue;
    }
    // The two lines across, each from x to y: round y from the end of one to the end of the
    // other, back along the other, and round x to the start.
    const [one, other] = lines;
    const back = other.clone({ insert: false }) as paper.Path;
    back.reverse();
    const regions: paper.Path[] = [];
    for (const roundY of waysRound(shut[y].path, one.lastSegment.point, back.firstSegment.point)) {
      for (const roundX of waysRound(shut[x].path, back.lastSegment.point, one.firstSegment.point)) {
        regions.push(closeThrough([one, roundY, back, roundX]));
      }
    }
    const middle = one.getPointAt(one.length / 2).add(other.getPointAt(other.length / 2)).divide(2);
    const region = between(regions, middle);
    if (region) patches.push({ shapes: [x, y], region });
    else leftover.push(...lines);
    leftover.push(...lines.slice(2));
  }
  if (patches.length === 0) return { shut, open };

  // Shapes joined (through any number of patches) become one outline.
  const group = shut.map((_, i) => i);
  const top = (i: number): number => (group[i] === i ? i : (group[i] = top(group[i])));
  for (const { shapes } of patches) for (const i of shapes) group[top(i)] = top(shapes[0]);
  // Sorted into groups all at once: some pieces have tens of thousands of little shapes.
  const groups = new Map<number, number[]>();
  shut.forEach((_, i) => {
    const members = groups.get(top(i));
    if (members) members.push(i);
    else groups.set(top(i), [i]);
  });
  const joined: { item: paper.Item | null; path: paper.Path }[] = [];
  const done = new Set<number>();
  shut.forEach(({ item, path }, i) => {
    const root = top(i);
    const members = groups.get(root)!;
    if (members.length === 1 && !patches.some(({ shapes }) => shapes.includes(i))) {
      joined.push({ item, path });
      return;
    }
    if (done.has(root)) return;
    done.add(root);
    let united: paper.PathItem = shut[members[0]].path.clone({ insert: false }) as paper.Path;
    for (const j of members.slice(1)) united = united.unite(shut[j].path, { insert: false });
    for (const { shapes, region } of patches) if (top(shapes[0]) === root) united = united.unite(region, { insert: false });
    const parts = united.className === "CompoundPath" ? (united.children as paper.Path[]) : [united as paper.Path];
    // Uniting can leave an empty one, which says it's at 0,0.
    const real = parts.filter((part) => part.segments.length > 2);
    if (goesRoundAll(real, members.map((j) => shut[j].path))) joined.push(...real.map((part) => ({ item: null, path: part })));
    else joined.push(...members.map((j) => shut[j]));
  });
  return { shut: joined, open: leftover };
}

/**
 * A piece's outlines, as paths: its closed shapes (each part of a compound one) and lines whose
 * ends meet; closed shapes joined by lines between them, as one (see bridgeShapes); with none,
 * the piece's lines joined end to end and closed (a piece traced with the pen and left open, often
 * at its fold, or drawn as separate lines). `item` is the shape in the piece, or null for joined
 * lines. Not notches, nor items `skip` leaves out.
 */
export function getPieceOutlines(root: paper.Item, skip?: (item: paper.Item) => boolean): { item: paper.Item | null; path: paper.Path }[] {
  let shut: { item: paper.Item | null; path: paper.Path }[] = [];
  let open: paper.Path[] = [];
  for (const { item, path } of getPieceShapes(root)) {
    if (item.data?.isNotch || skip?.(item)) continue;
    const parts = path.className === "CompoundPath" ? (path.children as paper.Path[]) : [path as paper.Path];
    for (const part of parts) {
      // An empty one (some PDFs have them) says it's at 0,0, however far from there the piece is.
      if (part.segments.length < 2) continue;
      if (isShut(part)) shut.push({ item: path.className === "CompoundPath" ? part : item, path: part });
      else if (part.length > 20 && part.segments.length >= 2) open.push(part);
    }
  }
  open = longestOnce(open);
  if (open.length === 0) return shut;
  ({ shut, open } = bridgeShapes(shut, open));
  if (open.length === 0) return shut;
  // Only when the lines could go round more than the closed shapes do (dots and circles drawn
  // inside a piece outlined with lines).
  const biggestShut = Math.max(0, ...shut.map(({ path }) => Math.abs(path.area)));
  const lineBounds = open.reduce((b, p) => b.unite(p.bounds), open[0].bounds.clone());
  if (lineBounds.width * lineBounds.height <= biggestShut * 1.2) return shut;
  const joined = joinLines(open)
    .filter((p) => p.segments.length >= 3 && Math.abs(p.area) > Math.max(100, biggestShut))
    .map((p) => {
      p.closed = true;
      return { item: null, path: p };
    });
  return [...shut, ...joined];
}

/** Outlines that take up less than this much of the space a piece's lines do aren't the piece, but something drawn in it. */
const LEAST_OF_PIECE = 0.5;

/** The same, of the shape the lines make together, which is closer to the piece than the space they're in. */
const LEAST_OF_SILHOUETTE = 0.85;

/**
 * A piece's shapes that are cut out: its outlines (an outline, a pocket), not the marks, lines
 * or labels drawn beside them (a "place on fold" bracket). When they don't go round most of the piece (its own
 * can't be put together, and what's found is a circle, a letter or bits of several sizes), it's the shape all its lines
 * make together, so nothing's laid on top of it.
 */
export function cutShapes(root: paper.Item): paper.Path[] {
  // A hidden layer (a size that's turned off) takes up no fabric.
  const outlines = withoutEdgeMarks(getCutOutlines(root, (item) => !isShown(item)).map(({ path }) => path));
  const shapes = getPieceShapes(root).filter(({ item }) => isShown(item));
  if (shapes.some(({ item }) => item.data?.isCuttingLine)) return outlines;
  const all = shapes
    .filter(({ item }) => !item.data?.isNotch)
    .flatMap(({ path }) => (path.className === "CompoundPath" ? (path.children as paper.Path[]) : [path as paper.Path]))
    .filter((path) => path.segments.length > 1 && !isPageFrame(path));
  const lines = all.filter((path) => path.length >= 96);
  if (lines.length === 0) return outlines;
  // The short ones too: an edge can be drawn as separate dashes.
  const silhouette = silhouetteOf(all, (bounds, cell) => (outlines.length > 0 ? rasterizePiece(outlines, bounds, cell, 0).mask.rows : []));
  if (silhouette) return silhouette.share >= LEAST_OF_SILHOUETTE ? outlines : silhouette.paths;
  const { width, height } = lines.reduce((all, p) => all.unite(p.bounds), lines[0].bounds);
  // Added up, not the space round them all: a few stars and page numbers are spread as far as the piece.
  const covered = outlines.reduce((sum, p) => sum + p.bounds.width * p.bounds.height, 0);
  if (covered >= width * height * LEAST_OF_PIECE) return outlines;
  const round = shapeRound(lines);
  return round ? [round] : outlines;
}

/** A closed shape that takes up less than this much of the space a piece's outline does is small enough to be a mark. */
const MOST_OF_MARK = 0.02;

/**
 * Outlines without the marks drawn across the edge of the biggest one (a star or moon to line pages up by): they
 * aren't cut, and what sticks out would keep the piece off the fabric's fold.
 */
function withoutEdgeMarks(outlines: paper.Path[]): paper.Path[] {
  if (outlines.length < 2) return outlines;
  const room = (path: paper.Path) => path.bounds.width * path.bounds.height;
  const biggest = outlines.reduce((a, b) => (room(b) > room(a) ? b : a));
  const most = room(biggest) * MOST_OF_MARK;
  return outlines.filter((path) => path === biggest || room(path) > most || biggest.bounds.contains(path.bounds) || !biggest.intersects(path));
}

/** The shape a string pulled tight round some lines makes, or null when they're all along one line. */
function shapeRound(lines: paper.Path[]): paper.Path | null {
  const points = lines
    .flatMap((l) => l.curves.flatMap((c) => (c.hasHandles() ? [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1] : [0, 1]).map((t) => c.getPointAtTime(t))))
    .sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (pts: paper.Point[]) => {
    const side: paper.Point[] = [];
    for (const pt of pts) {
      while (side.length >= 2 && side[side.length - 1].subtract(side[side.length - 2]).cross(pt.subtract(side[side.length - 2])) <= 0) side.pop();
      side.push(pt);
    }
    return side.slice(0, -1);
  };
  const round = [...half(points), ...half([...points].reverse())];
  if (round.length < 3) return null;
  return new paperScope!.Path({ segments: round, closed: true, insert: false });
}

/** A rectangle's sides, the shorter first, whichever way it's turned. Null for any other path. */
function rectangleSides(path: paper.Path): [number, number] | null {
  if (path.segments.length < 4 || path.segments.length > 5 || path.hasHandles()) return null;
  const corners = path.segments.map((s) => s.point).filter((p, i, all) => i === 0 || !p.isClose(all[i - 1], 0.5));
  if (corners.length === 5 && corners[4].isClose(corners[0], 0.5)) corners.pop();
  if (corners.length !== 4) return null;
  const [a, b, c, d] = corners;
  const square = Math.abs(a.getDistance(c) - b.getDistance(d)) < 1 && a.add(c).isClose(b.add(d), 2);
  if (!square) return null;
  const sides = [a.getDistance(b), b.getDistance(c)];
  return [Math.min(...sides), Math.max(...sides)];
}

/** A printed page is at least this wide, in pattern units, and at most this many times as long as it's wide. */
const LEAST_PAGE_WIDTH = 6.5 * 96;
const MOST_PAGE_LENGTH = 3;

let pageSizesKept: { key: string; project: paper.Project; sizes: [number, number][] } | null = null;

/**
 * The sizes of the borders printed round the pages a pattern came on, found by two of a size side by side. Split leaves
 * the ones that cross a piece in it. Kept until the pattern changes.
 */
function pageSizes(): [number, number][] {
  const project = paperScope!.project;
  const layers = project.layers.filter((l) => l.name !== "Background" && !l.data?.isHelper);
  const key = `${historyStamp()}|${layers.map((l) => `${l.name}:${l.children.length}`).join()}`;
  if (pageSizesKept?.key === key && pageSizesKept.project === project) return pageSizesKept.sizes;
  const boxes = (layers.flatMap((l) => l.getItems({ match: (i: paper.Item) => i.className === "Path" })) as paper.Path[]).flatMap((path) => {
    const sides = rectangleSides(path);
    return sides && sides[0] >= LEAST_PAGE_WIDTH && sides[1] <= sides[0] * MOST_PAGE_LENGTH ? [{ sides, box: path.bounds }] : [];
  });
  const sizes: [number, number][] = [];
  boxes.forEach((a, i) => {
    if (sizes.some((s) => isSameSize(s, a.sides))) return;
    const isBeside = (b: paper.Rectangle) => {
      const [x, y] = [Math.abs(a.box.x - b.x), Math.abs(a.box.y - b.y)];
      return (y < 2 && Math.abs(x - a.box.width) < 2) || (x < 2 && Math.abs(y - a.box.height) < 2);
    };
    if (boxes.slice(i + 1).some((b) => isSameSize(a.sides, b.sides) && isBeside(b.box))) sizes.push(a.sides);
  });
  pageSizesKept = { key, project, sizes };
  return sizes;
}

/** The page borders' sizes as text: what's worked out from a piece's outline can be kept while they're the same. */
export const pageSizesKey = (): string => JSON.stringify(pageSizes());

const isSameSize = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) < 2 && Math.abs(a[1] - b[1]) < 2;

/** Whether a path is the border printed round a page. */
export function isPageFrame(path: paper.Path): boolean {
  const sides = rectangleSides(path);
  return !!sides && sides[0] >= LEAST_PAGE_WIDTH - 2 && pageSizes().some((s) => isSameSize(s, sides));
}

/**
 * The outlines of a piece that it's cut on. When its cutting line is marked
 * (keepCuttingLine in alter/dart-geometry.ts), that's the only one, with a seam allowance added round it. Not the borders of the
 * pages the pattern was printed on, unless there's nothing else.
 */
export function getCutOutlines(root: paper.Item, skip?: (item: paper.Item) => boolean): ReturnType<typeof getPieceOutlines> {
  const isSet = getPieceShapes(root).some(({ item }) => item.data?.isCuttingLine && !skip?.(item));
  const outlines = getPieceOutlines(root, (item) => !!skip?.(item) || (isSet && !item.data?.isCuttingLine && !item.data?.isSeamAllowance));
  const ownOutlines = outlines.filter(({ path }) => !isPageFrame(path));
  return ownOutlines.length > 0 ? ownOutlines : outlines;
}

/** Whether an item is showing: it and everything it's in. */
function isShown(item: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur; cur = cur.parent) if (cur.visible === false) return false;
  return true;
}

/**
 * Whether an item in a piece is showing: not on a layer that's turned off, nor hidden on its own. The
 * piece itself doesn't count, as one that's being altered is hidden behind its copy.
 */
export function isShownIn(item: paper.Item, piece: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur && cur !== piece; cur = cur.parent) if (cur.visible === false) return false;
  return true;
}

/**
 * Whether there's anything to see of a line that's showing. A PDF can have lines drawn see-through, or in
 * white on its white paper.
 */
export function isDrawn(item: paper.Item, piece: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur && cur !== piece; cur = cur.parent) if (cur.opacity === 0) return false;
  const inked = (color: paper.Color | null) => !!color && color.alpha !== 0 && !isPaperColor(color);
  return (inked(item.strokeColor) && item.strokeWidth > 0) || inked(item.fillColor);
}

/**
 * Where a piece's cut shapes are (its outline, without the labels and fold arrows drawn outside
 * it), or all of it when it has none.
 */
function getCutBounds(layer: paper.Group, shapes = cutShapes(layer)): paper.Rectangle | null {
  if (layer.visible === false) return null;
  let bounds: paper.Rectangle | null = null;
  for (const path of shapes) {
    if (path.visible === false) continue;
    bounds = bounds ? bounds.unite(path.bounds) : path.bounds.clone();
  }
  return bounds && bounds.width > 0 && bounds.height > 0 ? bounds : getLayerContentBounds(layer);
}

/** Nothing in a copy counts as showing while what it's in is hidden. */
const cutBoundsKey = (copy: paper.Group) => `cut ${isShown(copy)} ${pageSizesKey()}`;

/**
 * The same for a copy on a fabric, kept until the copy changes: finding its outline looks at every
 * line in it, and how much of the fabric's used is asked for each time the fabric's drawn.
 */
function getCopyCutBounds(copy: paper.Group): paper.Rectangle | null {
  const memo = partMemo(copy.project, copy);
  const key = cutBoundsKey(copy);
  if (!memo.has(key)) memo.set(key, getCutBounds(copy));
  return (memo.get(key) as paper.Rectangle | null)?.clone() ?? null;
}

/** Moves a copy along with its fabric. Where its outline is moves with it, rather than being found again. */
export function shiftCopy(copy: paper.Group, by: paper.Point) {
  const key = cutBoundsKey(copy);
  const bounds = partMemo(copy.project, copy).get(key) as paper.Rectangle | null | undefined;
  copy.translate(by);
  if (bounds) partMemo(copy.project, copy).set(key, new paperScope!.Rectangle(bounds.point.add(by), bounds.size));
}

/** A straight stretch of a path: one or more straight lines in a row, the same way. `first` and
 * `last` are its curves' indices (round the end of a closed path, `last` is below `first`). */
export interface StraightRun {
  length: number;
  from: paper.Point;
  to: paper.Point;
  first: number;
  last: number;
}

/**
 * A curve that's straight to the eye: its handles lie along the line between its ends, to within
 * half a pixel. PDFs often draw a straight side as a curve like this.
 */
function isNearlyStraight(c: paper.Curve): boolean {
  const along = c.point2.subtract(c.point1);
  if (along.length < 1) return false;
  const dir = along.normalize();
  const off = (pt: paper.Point) => Math.abs(pt.subtract(c.point1).cross(dir));
  const inside = (pt: paper.Point) => {
    const t = pt.subtract(c.point1).dot(dir);
    return t >= -0.5 && t <= along.length + 0.5;
  };
  const h1 = c.point1.add(c.handle1);
  const h2 = c.point2.add(c.handle2);
  return off(h1) <= 0.5 && off(h2) <= 0.5 && inside(h1) && inside(h2);
}

/** The straight stretches of a path, each as long as it goes (a notch or a page join in a side
 * doesn't split it). */
export function straightRuns(path: paper.Path): StraightRun[] {
  const runs: StraightRun[] = [];
  const continues = (run: StraightRun, from: paper.Point, dir: paper.Point) =>
    Math.abs(run.to.subtract(run.from).getDirectedAngle(dir)) < 3 && run.to.getDistance(from) < 1;
  let run: StraightRun | null = null;
  path.curves.forEach((c, i) => {
    const straight = c.isStraight() || (c.handle1.length < 2 && c.handle2.length < 2) || isNearlyStraight(c);
    const dir = c.point2.subtract(c.point1);
    if (!straight || dir.length < 1e-3) {
      run = null;
    } else if (run && continues(run, c.point1, dir)) {
      run.to = c.point2;
      run.length += c.length;
      run.last = i;
    } else {
      run = { length: c.length, from: c.point1, to: c.point2, first: i, last: i };
      runs.push(run);
    }
  });
  // A closed path's start can be partway along a side: the side's two ends are one stretch.
  const head = runs[0];
  const tail = runs[runs.length - 1];
  if (path.closed && runs.length > 1 && head.first === 0 && tail.last === path.curves.length - 1 && continues(tail, head.from, head.to.subtract(head.from))) {
    runs[0] = { length: tail.length + head.length, from: tail.from, to: head.to, first: tail.first, last: head.last };
    runs.pop();
  }
  return runs;
}

/** A Shape as a path where it is (a Shape keeps its position in its matrix). */
function shapeAsPath(shape: paper.Shape): paper.Path {
  const path = shape.toPath(false);
  path.applyMatrix = true;
  return path;
}

export function getLayerContentBounds(layer: paper.Group, includeHidden = false): paper.Rectangle | null {
  if (!paperScope || (!includeHidden && layer.visible === false)) return null;
  const realChildren = layer.children.filter(c => c.name !== 'fabricBoundary' && !c.data?.isHelper && !isSetAside(c) && c.visible !== false);
  if (realChildren.length === 0) return null;
  let bounds: paper.Rectangle | null = null;
  for (let i = 0; i < realChildren.length; i++) {
    const b = realChildren[i].bounds;
    if (b && isFinite(b.x) && isFinite(b.y) && isFinite(b.width) && isFinite(b.height) && (b.width > 0 || b.height > 0)) {
      bounds = bounds ? bounds.unite(b) : b.clone();
    }
  }
  return bounds;
}

/** The box round some copies, or null when there's nothing in them. */
export function boundsOfCopies(copies: paper.Group[]): paper.Rectangle | null {
  return copies.reduce<paper.Rectangle | null>((all, copy) => {
    const b = getLayerContentBounds(copy);
    return b && all ? all.unite(b) : b ?? all;
  }, null);
}

/**
 * Turns a piece so its grainline runs down the fabric's length. With a nap or one-way print, its
 * one-way arrow points down. One with an arrow at each end goes the way up the pattern has the piece, so
 * all the pieces, and both of a pair, run the same way. Otherwise it's whichever way is nearer.
 */
export function snapLayerToGrain(layer: paper.Group): void {
  const info = getLayerGrainInfo(layer);
  if (info.axisAngle === null) return;

  const isDirectional = !!activeFabric().nap;
  if (isDirectional && info.oneWayVector) {
    const currentArrowAngle = info.oneWayVector.angle;
    const targetAngle = 90;
    let delta = targetAngle - currentArrowAngle;
    while (delta > 180) delta -= 360;
    while (delta < -180) delta += 360;
    rotateLayerItems(layer, delta);
    return;
  }

  let delta = 90 - info.axisAngle;
  // Which end of the grainline is first says nothing, so go by which is lower on the pattern (the right one, when it's level).
  if (isDirectional) {
    const drawn = getLayerGrainInfo(pieceOf(layer) ?? layer).axisAngle ?? info.axisAngle;
    const down = Math.sin((drawn * Math.PI) / 180);
    if (Math.abs(down) > 1e-3 ? down < 0 : Math.cos((drawn * Math.PI) / 180) < 0) delta += 180;
  }
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;

  if (!isDirectional) {
    if (delta > 90) delta -= 180;
    if (delta < -90) delta += 180;
  }

  rotateLayerItems(layer, delta);
}

/** How many of the fabric's `unit` (inches or centimetres) each unit is. */
const FABRIC_UNIT_SIZE: Record<FabricUnit, number> = { in: 1, yd: 36, cm: 1, m: 100 };

/** The same unit in the other system: inches and centimetres, yards and metres. */
const OTHER_SYSTEM: Record<FabricUnit, FabricUnit> = { in: "cm", yd: "m", cm: "in", m: "yd" };

export const FABRIC_UNITS: FabricUnit[] = ["in", "yd", "cm", "m"];

function isMetric(unit: FabricUnit): boolean {
  return unit === "cm" || unit === "m";
}

/** The units the fabric's width and length are typed in: inches and yards, or centimetres and metres, unless chosen. */
export function getFabricUnits(fab: Fabric = activeFabric()): { width: FabricUnit; length: FabricUnit } {
  const metric = fab.unit === "cm";
  const fits = (u: FabricUnit | undefined) => (u && isMetric(u) === metric ? u : undefined);
  return { width: fits(fab.widthUnit) ?? (metric ? "cm" : "in"), length: fits(fab.lengthUnit) ?? (metric ? "m" : "yd") };
}

/** A length in the fabric's `unit` (inches or centimetres), in `unit`. */
export function toFabricUnit(value: number, unit: FabricUnit): number {
  return value / FABRIC_UNIT_SIZE[unit];
}

export function fromFabricUnit(value: number, unit: FabricUnit): number {
  return value * FABRIC_UNIT_SIZE[unit];
}

/**
 * Makes the width or length typed in `unit`. In the other system, the fabric changes to it, and the
 * other field takes the same unit in that system. The numbers typed (the gap's too) stay as they are.
 */
export function setFabricUnit(field: "width" | "length", unit: FabricUnit) {
  const fab = activeFabric();
  const units = getFabricUnits();
  const typed = { width: toFabricUnit(fab.width, units.width), length: toFabricUnit(fab.length, units.length) };
  const system = isMetric(unit) ? "cm" : "in";
  if (system !== fab.unit) {
    fab.unit = system;
    units.width = OTHER_SYSTEM[units.width];
    units.length = OTHER_SYSTEM[units.length];
  }
  units[field] = unit;
  fab.width = fromFabricUnit(typed.width, units.width);
  fab.length = fromFabricUnit(typed.length, units.length);
  fab.widthUnit = units.width;
  fab.lengthUnit = units.length;
  fitFabricLength(fab);
}

/** A width or length in eighths where it is one (5 1/8), otherwise in decimals. */
export function formatFabricSize(value: number, unit: FabricUnit): string {
  const eighths = value * 8;
  if (!isMetric(unit) && Math.abs(eighths - Math.round(eighths)) < 1e-6) {
    const whole = Math.floor(Math.round(eighths) / 8);
    let num = Math.round(eighths) - whole * 8;
    let den = 8;
    while (num > 0 && num % 2 === 0) {
      num /= 2;
      den /= 2;
    }
    if (num === 0) return String(whole);
    return whole === 0 ? `${num}/${den}` : `${whole} ${num}/${den}`;
  }
  return String(Math.round(value * 1000) / 1000);
}

/**
 * A length of fabric (in the fabric's `unit`) as it's bought: in yards to the eighth, or metres
 * to the tenth, rounded up (enough) or down (no more than there is).
 */
export function formatFabricLength(value: number, round: "up" | "down", fab: Fabric = activeFabric()): string {
  const metric = fab.unit === "cm";
  const unit: FabricUnit = metric ? "m" : "yd";
  const steps = metric ? 10 : 8;
  const fit = round === "up" ? Math.ceil : Math.floor;
  const amount = fit(toFabricUnit(Math.max(0, value), unit) * steps - (round === "up" ? 1e-6 : -1e-6)) / steps;
  return `${formatFabricSize(amount, unit)} ${unit}`;
}

/** A length in the fabric's unit, rounded up as fabric's sold: to ⅛ yd, 10 cm, or a whole inch or centimetre. */
function roundUpLength(value: number, fab: Fabric = activeFabric()): number {
  const unit = getFabricUnits(fab).length;
  const step = unit === "yd" ? FABRIC_UNIT_SIZE.yd / 8 : unit === "m" ? FABRIC_UNIT_SIZE.m / 10 : 1;
  return Math.ceil(value / step - 1e-6) * step;
}

/** Pattern units in one of the fabric's units. */
function fabricPpi(fab: Fabric = activeFabric()): number {
  return fab.unit === "cm" ? 96 / 2.54 : 96;
}

/**
 * The fabric, in pattern units from its top left: the part pieces go on (folded along the grain,
 * the half next to the fold, on the left), its full width (selvedge to selvedge), and the space
 * between pieces. Null with no fabric size.
 */
export function getFabricArea(fab: Fabric = activeFabric()): { width: number; length: number; fullWidth: number; folded: boolean; gap: number; ppi: number } | null {
  if (!(fab.width > 0 && fab.length > 0)) return null;
  const ppi = fabricPpi(fab);
  const fullWidth = fab.width * ppi;
  const folded = !!fab.folded;
  return {
    width: folded ? fullWidth / 2 : fullWidth,
    length: fab.length * ppi,
    fullWidth,
    folded,
    gap: Math.max(0, (fab.gap ?? 0) * ppi),
    ppi,
  };
}

/** Whether a layer is what was drawn over the pattern in Project, not a piece. */
export function isMarkingsLayer(layer: paper.Item): boolean {
  return !!layer.data?.isMarkings || layer.name === "Markings";
}

/** Room between the pattern and the fabric beside it, and between fabrics: two inches. */
export const PAGE_GAP_PX = 192;

/** The fabrics shown as pages beside the pattern: those with a width. */
export function pageFabrics(): Fabric[] {
  return settings.fabrics.filter((f) => f.width > 0);
}

/** How wide a fabric's page is: the part pieces go on (folded, the half by the fold). */
function pageWidth(fab: Fabric): number {
  const full = fab.width * fabricPpi(fab);
  return fab.folded ? full / 2 : full;
}

/**
 * Where a fabric is (the one being laid out when none is given): its top-left corner. The fabrics
 * are pages in a row to the right of the pattern, level with its top. The pieces stay where the
 * pattern has them; each fabric holds their copies, placed from its corner. Markings don't count:
 * they can be drawn on a fabric, which would then be moved out from under them.
 */
export function fabricOrigin(fab: Fabric = activeFabric()): paper.Point {
  const sb = settings.svgBounds;
  let bounds: paper.Rectangle | null =
    sb && sb.width > 0 && sb.height > 0 ? new paperScope!.Rectangle(sb.x, sb.y, sb.width, sb.height) : null;
  for (const layer of paperScope?.project?.layers ?? []) {
    if (layer.name === "Background" || layer.data?.isHelper || layer.data?.isLayoutFabric || isMarkingsLayer(layer)) continue;
    const b = getLayerContentBounds(layer, true);
    if (b) bounds = bounds ? bounds.unite(b) : b;
  }
  let x = bounds ? bounds.right + PAGE_GAP_PX : 0;
  for (const other of pageFabrics()) {
    if (other.id === fab.id) break;
    x += pageWidth(other) + PAGE_GAP_PX;
  }
  return new paperScope!.Point(x, bounds?.top ?? 0);
}

/**
 * The fabrics' pages as they're shown beside the pattern (none while they're hidden): each one's
 * rectangle, as long as the fabric (or, with no length yet, as long as it's wide).
 */
export function fabricPages(): { fabric: Fabric; rect: paper.Rectangle }[] {
  if (!paperScope || settings.showFabrics === false) return [];
  return pageFabrics().map((fabric) => {
    const width = pageWidth(fabric);
    const length = fabric.length > 0 ? fabric.length * fabricPpi(fabric) : width;
    return { fabric, rect: new paperScope!.Rectangle(fabricOrigin(fabric), new paperScope!.Size(width, length)) };
  });
}

/** The fabric whose page (or the tab above it, its name and size) is at a point, at this zoom. */
export function fabricPageAt(pt: paper.Point, zoom: number): Fabric | null {
  const tab = 24 / Math.max(0.01, zoom);
  for (const { fabric, rect } of fabricPages()) {
    if (rect.contains(pt)) return fabric;
    const above = new paperScope!.Rectangle(rect.left, rect.top - tab, Math.max(rect.width, 240 / Math.max(0.01, zoom)), tab);
    if (above.contains(pt)) return fabric;
  }
  return null;
}

/** The copies on a fabric (the one being laid out when none is given) that are shown. */
function layoutLayers(fab: Fabric = activeFabric()): paper.Group[] {
  return layoutCopies().filter(
    (l) => l.data.layoutFabric === fab.id && l.visible !== false &&
      l.children.some((c) => c.name !== "fabricBoundary" && !c.data?.isHelper && c.visible !== false),
  );
}

/** What a copy is called in the summary: its piece's name, numbered when the piece has more than one. */
function layoutName(layer: paper.Group): string {
  if (!layer.data?.isLayoutCopy) return layer.name;
  const of = layer.data.layoutCopyOf as string;
  const several = layoutCopies().filter((l) => l.data.layoutFabric === layer.data.layoutFabric && l.data.layoutCopyOf === of).length > 1;
  return several ? layer.name : of;
}

/** The piece a copy is of, or the piece itself. */
function pieceOf(layer: paper.Group): paper.Layer | undefined {
  if (!layer.data?.isLayoutCopy) return layer as paper.Layer;
  return paperScope!.project.layers.find((l) => l.name === layer.data.layoutCopyOf && l.name !== "Background");
}

/** The row a piece (or a copy of it) has on the fabric being laid out; one on the main fabric when there's no way to tell. */
function cutRowOf(layer: paper.Group): CutRow | null {
  const fabric = (layer.data?.layoutFabric as string | undefined) ?? activeFabric().id;
  const piece = pieceOf(layer);
  return piece && layoutHooks.getCutRow ? layoutHooks.getCutRow(piece, fabric) : { fabric, count: 1, onFold: false };
}

/**
 * How the layout uses the fabric, from where the pieces are now, in the fabric's unit: the length
 * used (to the bottom of the lowest piece across it, past its end too) and left, how much more
 * the pieces past its end need, and the pieces to cut that aren't across it. `neededPx` is the
 * length used, in pattern units. Null with no fabric size, or no piece on it yet.
 */
export function getLayoutSummary(fab: Fabric = activeFabric()): { usedLength: number; leftLength: number; moreLength: number; neededPx: number; offNames: string[] } | null {
  const area = getFabricArea(fab);
  if (!area) return null;
  // Across the fabric, and down it as far as it goes or further: more fabric would hold it.
  const fabric = new paperScope!.Rectangle(0, 0, area.width, Number.MAX_SAFE_INTEGER).expand(1);
  const corner = fabricOrigin(fab);
  let usedPx = 0;
  let anyOn = false;
  const offNames: string[] = [];
  for (const layer of layoutLayers(fab)) {
    if (!cutRowOf(layer)) continue;
    const onPage = getCopyCutBounds(layer);
    if (!onPage || onPage.width <= 0 || onPage.height <= 0) continue;
    // From the fabric's corner.
    const b = new paperScope!.Rectangle(onPage.point.subtract(corner), onPage.size);
    if (fabric.contains(b)) {
      anyOn = true;
      usedPx = Math.max(usedPx, b.bottom);
    } else {
      offNames.push(layoutName(layer));
    }
  }
  if (!anyOn) return null;
  const more = usedPx - area.length;
  return {
    usedLength: usedPx / area.ppi,
    leftLength: Math.max(0, area.length - usedPx) / area.ppi,
    moreLength: more > 0.5 ? more / area.ppi : 0,
    neededPx: usedPx,
    offNames,
  };
}

/** Makes a fabric as long as its layout needs, unless its length was typed. */
export function fitFabricLength(fab: Fabric): void {
  if (!fab.autoLength) return;
  const used = getLayoutSummary(fab)?.usedLength ?? 0;
  if (used > 0) fab.length = roundUpLength(used, fab);
}

interface AutofitResult {
  placedCount: number;
  unplacedNames: string[];
  /** Pieces cut on the fold with no fold to put against the fabric's. */
  notOnFoldNames?: string[];
  usedWidthPx: number;
  usedLengthPx: number;
}

/**
 * Turns a piece cut on the fold so its fold line lies along the fabric's fold (the left side)
 * with the piece beside it. A quarter turn at most to line it up, and a half turn to bring the
 * piece to the right side if `allow180`. Without that it's turned over instead: cut through both
 * layers, a piece on the fold comes out the same. Returns false when it has no fold.
 */
function turnFoldToSide(layer: paper.Group, allow180: boolean): boolean {
  const fold = () => layoutHooks.getFoldEdge?.(layer) ?? null;
  const edge = fold();
  if (!edge) return false;
  let delta = 90 - edge.b.subtract(edge.a).angle;
  delta = ((delta % 180) + 180) % 180;
  if (delta > 90) delta -= 180;
  // A fold is usually along the grain, so this is usually nothing once the piece is on grain.
  if (Math.abs(delta) > 0.01) rotateLayerItems(layer, delta);
  const lined = fold();
  const bounds = getCutBounds(layer);
  if (!lined || !bounds) return false;
  if (bounds.center.x < lined.a.x) {
    if (allow180) rotateLayerItems(layer, 180, bounds.center);
    else layer.scale(-1, 1, bounds.center);
  }
  return true;
}

/**
 * Lays the pieces out on the fabric. Pieces that don't fit in its length go on past its end (see
 * getLayoutSummary for how much more that needs). Unless the length was typed, it's set to what
 * the layout uses (rounded up as fabric's sold), each time.
 */
export function autofitPieces(): AutofitResult {
  if (!paperScope || !paperScope.project) {
    return { placedCount: 0, unplacedNames: [], usedWidthPx: 0, usedLengthPx: 0 };
  }

  const fab = activeFabric();
  if (!(fab.width > 0)) {
    return { placedCount: 0, unplacedNames: layoutLayers().map(layoutName), usedWidthPx: 0, usedLengthPx: 0 };
  }

  pushHistory();
  // The copies each piece needs are made now, and fitted.
  layoutHooks.startLayingOut?.();
  const layers = layoutLayers();
  if (layers.length === 0) return { placedCount: 0, unplacedNames: [], usedWidthPx: 0, usedLengthPx: 0 };
  // Fitted from the fabric's corner, then put back beside the pattern.
  const corner = fabricOrigin();
  layers.forEach((l) => translateLayerItems(l, corner.multiply(-1)));

  // Laid out on fabric long enough for every piece one below the other, however it's turned: what
  // fits goes on the fabric there is first, and the rest past its end.
  const stacked = layers.reduce((sum, l) => {
    const b = getLayerContentBounds(l);
    return sum + (b ? Math.hypot(b.width, b.height) : 0) + (fab.gap ?? 0) * fabricPpi();
  }, 0);
  const fillLength = !!fab.autoLength || !(fab.length > 0);
  const length = fillLength ? 0 : fab.length;
  fab.length = Math.max(length || 0, Math.ceil(stacked / fabricPpi()) + 1);
  // The grid's as fine as for the fabric there is (or as wide as it is long, with no length).
  const result = placePieces(layers, getFabricArea()!, (length || fab.width) * fabricPpi());
  layers.forEach((l) => translateLayerItems(l, corner));
  fab.length = !fillLength ? length : result.placedCount > 0 ? roundUpLength(result.usedLengthPx / fabricPpi()) : 0;
  if (fillLength) fab.autoLength = true;
  layoutHooks.saveSettings?.();
  return result;
}

/** The most cells the layout grid may have: a few million is quick, and a few hundred million is a crash. */
const MAX_GRID_CELLS = 4_000_000;

/** How far a piece's edge can be from its fold line, in pattern units, and still be the same edge: an eighth of an inch. */
const FOLD_REACH = 12;

/** The most cells one piece's own grid may have. */
const MAX_PIECE_CELLS = 500_000;

function placePieces(layers: paper.Group[], area: NonNullable<ReturnType<typeof getFabricArea>>, gridLength: number): AutofitResult {
  const scope = paperScope!;

  const fabricW = Math.max(1, area.fullWidth);
  const gapPx = area.gap;
  // Without a nap, a piece can go either way up, whatever its grainline's arrows say.
  const allow180 = !activeFabric().nap;

  // Folded fabric: the pieces go on the half next to the fold.
  const folded = area.folded;
  const usableW = Math.max(1, area.width);
  const usableH = Math.max(1, area.length);

  // Fine enough to fit pieces closely (about an eighth of an inch on most fabric), and not so
  // fine that trying many orders is slow.
  // A big pattern (many pieces, each one below the other) would make a grid of hundreds of
  // millions of cells and run out of memory, so the cells grow until the grid is a size it can hold.
  const fineCellPx = Math.max(6, Math.ceil(Math.max(fabricW, gridLength, 960) / 600));
  // A piece as big as the whole pattern also gets coarser cells, so its own grid stays a size it can fill.
  const biggestPiece = layers.reduce((most, l) => {
    const b = getLayerContentBounds(l);
    return b ? Math.max(most, b.width * b.height) : most;
  }, 0);
  const cellPx = Math.max(
    fineCellPx,
    Math.ceil(Math.sqrt((usableW * usableH) / MAX_GRID_CELLS)),
    Math.ceil(Math.sqrt(biggestPiece / MAX_PIECE_CELLS)),
  );
  const gridW = Math.max(1, Math.floor(usableW / cellPx));
  const gridH = Math.max(1, Math.floor(usableH / cellPx));
  const padCells = Math.ceil(gapPx / 2 / cellPx - 1e-6);

  interface Piece {
    layer: paper.Group;
    onFold: boolean;
    /** What goes on the fabric's fold, for a piece cut on it. */
    foldX: number;
    /** The grid's corner (in pattern units) the masks are from: centred on the piece, so turning
     * the mask is turning the piece about its centre. */
    origin: paper.Point;
    bounds: paper.Rectangle;
    masks: Mask[];
    /** As good as the fabric's width: it goes across the middle of it, with nothing beside it. */
    isFullWidth: boolean;
    area: number;
  }

  const pieces: Piece[] = [];
  const skipped: paper.Group[] = [];
  const notOnFoldNames: string[] = [];
  for (const layer of layers) {
    const row = cutRowOf(layer);
    if (!row) {
      skipped.push(layer);
      continue;
    }
    snapLayerToGrain(layer);
    const wantsFold = folded && row.onFold;
    const onFold = wantsFold && turnFoldToSide(layer, allow180);
    if (wantsFold && !onFold) notOnFoldNames.push(layoutName(layer));
    // Once for the whole fit: finding them is most of the work on a piece with a lot of lines.
    const shapes = cutShapes(layer);
    const bounds = getCutBounds(layer, shapes);
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      // A stray line, with nothing to cut.
      skipped.push(layer);
      continue;
    }
    const { mask, origin } = rasterizePiece(shapes, bounds, cellPx, padCells);
    // A piece on the fold has no gap on the fold's side.
    let masks = [onFold ? trimLeft(mask, padCells) : mask];
    if (allow180 && !onFold) masks.push(turnMask(mask));
    // One that fits across the fabric, but not with a gap at the edges or rounded up to whole cells: the gap's only between pieces.
    const isFullWidth = masks[0].w > gridW && bounds.width <= usableW + 0.5;
    if (isFullWidth) masks = masks.map((m) => trimToWidth(m, gridW, onFold));
    // Its fold line, not a line that sticks out a little past it.
    const fold = onFold ? layoutHooks.getFoldEdge?.(layer) : null;
    const foldX = fold && Math.abs(fold.a.x - bounds.left) < FOLD_REACH ? fold.a.x : bounds.left;
    pieces.push({ layer, onFold, foldX, origin, bounds, masks, isFullWidth, area: bounds.width * bounds.height });
  }

  // Tries orders of the pieces, each one placed in the first spot it fits (top first, then
  // left), the way up that fits higher; keeps the order that's shortest. Pieces on the fold
  // first: they can only go along it.
  const byFold = (a: Piece, b: Piece) => Number(b.onFold) - Number(a.onFold);
  const orders: Piece[][] = [
    [...pieces].sort((a, b) => byFold(a, b) || b.area - a.area),
    [...pieces].sort((a, b) => byFold(a, b) || b.bounds.height - a.bounds.height),
    [...pieces].sort((a, b) => byFold(a, b) || b.bounds.width - a.bounds.width),
    [...pieces].sort((a, b) => byFold(a, b) || Math.max(b.bounds.width, b.bounds.height) - Math.max(a.bounds.width, a.bounds.height)),
  ];
  let best: Packing<Piece> | null = null;
  const started = Date.now();
  const random = seededRandom(pieces.length * 7919 + gridW);
  for (let attempt = 0; attempt < 60; attempt++) {
    let order = orders[attempt];
    if (!order) {
      // Another try: the best order so far with a few pieces swapped.
      order = [...best!.order];
      const swaps = 1 + Math.floor(random() * 3);
      for (let i = 0; i < swaps && order.length > 1; i++) {
        const a = Math.floor(random() * order.length);
        const b = Math.floor(random() * order.length);
        if (order[a].onFold === order[b].onFold) [order[a], order[b]] = [order[b], order[a]];
      }
    }
    const packing = pack(order, gridW, gridH);
    if (!best || isBetter(packing, best)) best = packing;
    if (Date.now() - started > 700) break;
  }

  let placedCount = 0;
  const unplacedNames: string[] = [];
  let maxRightPx = 0;
  let maxBottomPx = 0;
  let overflowCursorY = gapPx;

  for (const piece of best?.order ?? []) {
    const spot = best!.spots.get(piece);
    if (spot) {
      // Turned about the middle of its box, which leaves the box as it was.
      if (spot.turned) rotateLayerItems(piece.layer, 180, piece.bounds.center);
      const by = new scope.Point(spot.gx * cellPx - piece.origin.x, spot.gy * cellPx - piece.origin.y);
      // The piece's fold line right on the fabric's fold.
      if (piece.onFold) by.x = -piece.foldX;
      else if (piece.isFullWidth) by.x = usableW / 2 - piece.bounds.center.x;
      translateLayerItems(piece.layer, by);
      placedCount++;
      maxRightPx = Math.max(maxRightPx, piece.bounds.right + by.x);
      maxBottomPx = Math.max(maxBottomPx, piece.bounds.bottom + by.y);
    } else {
      unplacedNames.push(layoutName(piece.layer) || "Piece");
      const b = piece.bounds;
      translateLayerItems(piece.layer, new scope.Point(fabricW + gapPx + 24 - b.left, overflowCursorY - b.top));
      overflowCursorY += b.height + gapPx + 16;
    }
  }

  // Pieces left out go beside the fabric, out of the way.
  for (const layer of skipped) {
    const b = getLayerContentBounds(layer);
    if (!b) continue;
    translateLayerItems(layer, new scope.Point(fabricW + gapPx + 24 - b.left, overflowCursorY - b.top));
    overflowCursorY += b.height + gapPx + 16;
  }

  return {
    placedCount,
    unplacedNames,
    notOnFoldNames,
    usedWidthPx: maxRightPx,
    usedLengthPx: maxBottomPx
  };
}

/** Where a piece takes up the fabric, on a grid: each row's runs of filled cells. */
interface Mask {
  w: number;
  h: number;
  /** For each row, its runs as [first, last] cells. */
  rows: [number, number][][];
}

/** Where each piece went: its grid cell, and whether it's turned. */
interface Packing<P> {
  order: P[];
  spots: Map<P, { gx: number; gy: number; turned: boolean }>;
  unplaced: number;
  bottom: number;
  right: number;
}

function isBetter<P>(a: Packing<P>, b: Packing<P>): boolean {
  if (a.unplaced !== b.unplaced) return a.unplaced < b.unplaced;
  if (a.bottom !== b.bottom) return a.bottom < b.bottom;
  return a.right < b.right;
}

/** Repeatable "random" numbers, so the same pattern lays out the same way each time. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * A piece on a grid of `cell`-sized squares centred on it, with `pad` cells round it for the gap:
 * a cell's filled if its centre is inside the piece or its outline crosses it.
 */
function rasterizePiece(shapes: paper.Path[], bounds: paper.Rectangle, cell: number, pad: number): { mask: Mask; origin: paper.Point } {
  const scope = paperScope!;
  const rawW = Math.max(1, Math.ceil(bounds.width / cell));
  const rawH = Math.max(1, Math.ceil(bounds.height / cell));
  const w = rawW + pad * 2;
  const h = rawH + pad * 2;
  const origin = new scope.Point(bounds.center.x - (w * cell) / 2, bounds.center.y - (h * cell) / 2);
  const grid = new Uint8Array(w * h);
  const mark = (x: number, y: number) => {
    const c = Math.floor((x - origin.x) / cell);
    const r = Math.floor((y - origin.y) / cell);
    if (c >= 0 && c < w && r >= 0 && r < h) grid[r * w + c] = 1;
  };
  /**
   * Fills the cells whose centres are inside a polygon, a row at a time: where each edge crosses
   * a row's middle, the cells between a crossing that goes in and the one that comes out.
   */
  const fillPolygon = (pts: paper.Point[]) => {
    if (pts.length < 3) return;
    const crossings = new Map<number, [number, number][]>();
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if (a.y === b.y) continue;
      const lo = Math.min(a.y, b.y);
      const hi = Math.max(a.y, b.y);
      const first = Math.max(pad, Math.ceil((lo - origin.y) / cell - 0.5));
      const last = Math.min(h - pad - 1, Math.ceil((hi - origin.y) / cell - 0.5) - 1);
      for (let r = first; r <= last; r++) {
        const y = origin.y + (r + 0.5) * cell;
        const x = a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y);
        const row = crossings.get(r);
        if (row) row.push([x, b.y > a.y ? 1 : -1]);
        else crossings.set(r, [[x, b.y > a.y ? 1 : -1]]);
      }
    }
    for (const [r, row] of crossings) {
      row.sort((p, q) => p[0] - q[0]);
      let winding = 0;
      for (let i = 0; i < row.length - 1; i++) {
        winding += row[i][1];
        if (winding === 0) continue;
        const from = Math.max(pad, Math.ceil((row[i][0] - origin.x) / cell - 0.5));
        const to = Math.min(w - pad - 1, Math.ceil((row[i + 1][0] - origin.x) / cell - 0.5) - 1);
        for (let c = from; c <= to; c++) grid[r * w + c] = 1;
      }
    }
  };
  if (shapes.length === 0) {
    for (let r = pad; r < h - pad; r++) for (let c = pad; c < w - pad; c++) grid[r * w + c] = 1;
  } else {
    for (const shape of shapes) {
      // The outline as points, close enough together that no corner is missed between cell centres.
      const pts: paper.Point[] = [];
      for (const curve of shape.curves) {
        const steps = Math.max(1, Math.ceil(curve.length / (cell / 3)));
        for (let i = 0; i < steps; i++) pts.push(curve.getPointAtTime(i / steps));
      }
      if (!shape.closed && shape.lastSegment) pts.push(shape.lastSegment.point);
      for (const pt of pts) mark(pt.x, pt.y);
      fillPolygon(pts);
    }
  }
  // The gap: grown by `pad` cells each way.
  let filled = grid;
  if (pad > 0) {
    filled = new Uint8Array(w * h);
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        if (!grid[r * w + c]) continue;
        for (let dr = Math.max(0, r - pad); dr <= Math.min(h - 1, r + pad); dr++) {
          filled.fill(1, dr * w + Math.max(0, c - pad), dr * w + Math.min(w - 1, c + pad) + 1);
        }
      }
    }
  }
  const rows: [number, number][][] = [];
  for (let r = 0; r < h; r++) {
    const runs: [number, number][] = [];
    for (let c = 0; c < w; c++) {
      if (!filled[r * w + c]) continue;
      if (runs.length && runs[runs.length - 1][1] === c - 1) runs[runs.length - 1][1] = c;
      else runs.push([c, c]);
    }
    rows.push(runs);
  }
  return { mask: { w, h, rows }, origin };
}

/** The mask turned half way round (about its centre). */
function turnMask(mask: Mask): Mask {
  const rows = [...mask.rows].reverse().map((runs) =>
    runs.map(([a, b]) => [mask.w - 1 - b, mask.w - 1 - a] as [number, number]).reverse(),
  );
  return { ...mask, rows };
}

/** The mask without its gap on the left (a piece on the fold). */
function trimLeft(mask: Mask, pad: number): Mask {
  const rows = mask.rows.map((runs) =>
    runs.filter(([, b]) => b >= pad).map(([a, b]) => [Math.max(0, a - pad), b - pad] as [number, number]),
  );
  return { w: mask.w - pad, h: mask.h, rows };
}

/** The mask made as wide as the fabric, by taking off what's over at each side (only the right, for a piece on the fold). */
function trimToWidth(mask: Mask, width: number, onFold: boolean): Mask {
  const left = onFold ? 0 : Math.floor((mask.w - width) / 2);
  const rows = mask.rows.map((runs) =>
    runs.map(([a, b]) => [Math.max(0, a - left), Math.min(width - 1, b - left)] as [number, number]).filter(([a, b]) => a <= b),
  );
  return { w: width, h: mask.h, rows };
}

/** Places the pieces in order, each in the first spot it fits, top first then left. */
function pack<P extends { onFold: boolean; masks: Mask[] }>(order: P[], gridW: number, gridH: number): Packing<P> {
  const filled = new Uint8Array(gridW * gridH);
  // For each cell, the last filled column at or before it in its row (-1 for none), to check a run at once.
  const lastFilled = new Int32Array(gridW * gridH).fill(-1);
  /** The next column worth trying: `gx` when the mask fits there, or the first past what's in its way. */
  const nextTry = (mask: Mask, gx: number, gy: number) => {
    for (let r = 0; r < mask.h; r++) {
      const base = (gy + r) * gridW;
      for (const [a, b] of mask.rows[r]) {
        const last = lastFilled[base + gx + b];
        if (last >= gx + a) return last - a + 1;
      }
    }
    return gx;
  };
  const firstSpot = (mask: Mask, onFold: boolean): { gx: number; gy: number } | null => {
    if (mask.w > gridW || mask.h > gridH) return null;
    const lastGx = onFold ? 0 : gridW - mask.w;
    for (let gy = 0; gy <= gridH - mask.h; gy++) {
      for (let gx = 0; gx <= lastGx; ) {
        const next = nextTry(mask, gx, gy);
        if (next === gx) return { gx, gy };
        gx = next;
      }
    }
    return null;
  };
  const stamp = (mask: Mask, gx: number, gy: number) => {
    for (let r = 0; r < mask.h; r++) {
      const row = gy + r;
      for (const [a, b] of mask.rows[r]) filled.fill(1, row * gridW + gx + a, row * gridW + gx + b + 1);
      let last = -1;
      for (let c = 0; c < gridW; c++) {
        if (filled[row * gridW + c]) last = c;
        lastFilled[row * gridW + c] = last;
      }
    }
  };

  const spots = new Map<P, { gx: number; gy: number; turned: boolean }>();
  let unplaced = 0;
  let bottom = 0;
  let right = 0;
  for (const piece of order) {
    let chosen: { gx: number; gy: number; turned: boolean; mask: Mask } | null = null;
    piece.masks.forEach((mask, i) => {
      const spot = firstSpot(mask, piece.onFold);
      if (spot && (!chosen || spot.gy < chosen.gy || (spot.gy === chosen.gy && spot.gx < chosen.gx))) {
        chosen = { ...spot, turned: i === 1, mask };
      }
    });
    if (!chosen) {
      unplaced++;
      continue;
    }
    const { gx, gy, turned, mask } = chosen as { gx: number; gy: number; turned: boolean; mask: Mask };
    stamp(mask, gx, gy);
    spots.set(piece, { gx, gy, turned });
    bottom = Math.max(bottom, gy + mask.h);
    right = Math.max(right, gx + mask.w);
  }
  return { order, spots, unplaced, bottom, right };
}
