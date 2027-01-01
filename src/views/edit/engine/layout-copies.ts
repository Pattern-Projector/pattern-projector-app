/**
 * How each piece is cut, and its copies on the fabrics: one for each piece to cut, turned over
 * for the other of a pair, opened out across the fold for a piece cut on the fold.
 *
 * Each fabric is a page beside the pattern, holding the copies once it's been laid out (Fit on
 * fabric used). The copies are made from their piece (so changes to it carry over), in the
 * Background layer: never part of the pattern, not in the history, and saved only as the layout
 * (see addLayoutForSaving). What is kept is each piece's cutting (its rows, in `data.cutting`),
 * which straight edge is its fold, and where its copies were put on each fabric (in the fabric),
 * so the layout comes back the same after undo or reopening.
 */
import { t } from "@/lib/i18n";
import { hiddenLayersOn, putAwayPieceNames } from "./layers";
import { isFoldLabel } from "@/lib/pattern-geometry/cut-notes";
import { MAIN_FABRIC_ID, clampCutCount, isLaidOut, fabricsFromSaved, guessCutting, rightWayUp, rowsFromLegacyChoice, turnedOver, type CutRow, type Fabric, type LegacyCutChoice, type PieceCutting } from "@/lib/cutting";
import { paperScope, settings, activeFabric, isLayoutCopy, layoutCopies, layoutCopiesGroup, copyKey } from "./state";
import { fabricName } from "./fabrics";
import { PAGE_GAP_PX, isMarkingsLayer, boundsOfCopies, fabricOrigin, fitFabricLength, getFabricArea, pageFabrics, getLayerContentBounds, getLayerGrainInfo, getCutOutlines, getPieceShapes, isDrawn, isShownIn, pageSizesKey, shiftCopy, straightRuns, type StraightRun } from "./layout";
import { resolveSeamSourcePath } from "./seam";
import { pushHistory } from "./history";
import { layerStamp, partMemo } from "./pattern-snapshot";

/** How a piece was cut before cutting rows. */
type CutChoice = LegacyCutChoice;

/** How patterns saved before cutting rows kept a piece's cutting and its copies. */
interface LegacyLayoutData {
  cut?: CutChoice;
  copies?: number[][];
}

const COPY_GAP_PX = 24;

function legacyLayoutData(layer: paper.Layer): LegacyLayoutData {
  return (layer.data?.layout as LegacyLayoutData | undefined) ?? {};
}

/** The pieces that can go on the layout: the pattern's layers. */
export function getLayoutPieces(): paper.Layer[] {
  // Not the piece an alteration started from: it's put away, so it's not laid out or cut.
  const putAway = putAwayPieceNames();
  return paperScope?.project?.layers.filter((l) => l.name !== "Background" && !l.data?.isHelper && !isLayoutCopy(l) && !putAway.has(l.name)) ?? [];
}

/** The piece a copy is of. */
export function pieceOfCopy(copy: paper.Item): paper.Layer | null {
  return getLayoutPieces().find((l) => l.name === copy.data?.layoutCopyOf) ?? null;
}

/**
 * How a piece is cut: what was kept, otherwise what an older pattern kept (a choice, which was
 * the person's), otherwise a guess from its cutting note.
 */
/** Whether a layer is a piece that's cut out: not Markings, and not what Split left over (the printed sheet around the pieces). */
export function isCutPiece(layer: paper.Layer): boolean {
  if (isMarkingsLayer(layer)) return false;
  return !(layer.data?.isLeftovers || layer.name === t("Edit.leftovers"));
}

export function getCutting(layer: paper.Layer): PieceCutting {
  if (!isCutPiece(layer)) return { rows: [], confirmed: true };
  const stored = layer.data?.cutting as PieceCutting | undefined;
  if (stored) return stored;
  const chosen = legacyLayoutData(layer).cut;
  if (chosen) return { rows: rowsFromLegacyChoice(chosen), confirmed: true };
  return guessCutting(layer.data?.cutInfo, settings.fabrics);
}

/** Keeps how a piece is cut. Its copies start afresh, on every fabric, but those shown that are still right stay where they are. */
export function setCutting(layer: paper.Layer, cutting: PieceCutting) {
  const rows = cutting.rows.map((row) => ({ ...row, count: clampCutCount(row.count) }));
  for (const { id, folded } of settings.fabrics) takeWrongWayCopies(layer, id, layoutNeeds(getCutRow(layer, id), !!folded), layoutNeeds(rows.find((row) => row.fabric === id) ?? null, !!folded));
  const data = { ...layer.data };
  delete data.layout;
  layer.data = { ...data, cutting: { ...cutting, rows } };
  for (const fabric of settings.fabrics) delete fabric.placements[layer.name];
}

/** The row a piece has on a fabric (the one being laid out when none is given), or null when it isn't cut from it. */
export function getCutRow(layer: paper.Layer, fabricId: string = activeFabric().id): CutRow | null {
  return getCutting(layer).rows.find((row) => row.fabric === fabricId) ?? null;
}

/** How a piece is cut on the fabric being laid out, as one of the old choices. */
export function getCutChoice(layer: paper.Layer): CutChoice {
  const row = getCutRow(layer);
  if (!row) return "skip";
  if (row.onFold) return row.count >= 2 ? "pairFold" : "fold";
  return row.count >= 2 ? "pair" : "one";
}

/** Makes the menu's choice the piece's row on the fabric being laid out; its rows on other fabrics stay. */
export function setCutChoice(layer: paper.Layer, choice: CutChoice) {
  const fabric = activeFabric().id;
  const rows = getCutting(layer).rows.filter((row) => row.fabric !== fabric);
  setCutting(layer, { ...getCutting(layer), rows: [...rowsFromLegacyChoice(choice, fabric), ...rows], confirmed: true });
}

/** What the layout shows for a row: its copies on the fabric, and whether each is opened out (its other half shown). */
interface LayoutNeeds {
  half: boolean;
  /** One for each copy, true when it's turned over. */
  copies: boolean[];
}

/**
 * What the layout needs for a row: a copy on the fabric for each piece to cut (the piece itself
 * stays where the pattern has it). Pieces cut off the fold go the way the row says: the right way
 * up or turned over, taken in turn. On folded fabric each placement cuts two layers, one each way,
 * so it takes as many placements as the larger of the two. A piece on the fold is opened out
 * (unless the fabric is folded, where it goes against the fold), once for each piece to cut.
 */
export function layoutNeeds(row: CutRow | null, folded: boolean): LayoutNeeds {
  if (!row) return { half: false, copies: [] };
  const count = clampCutCount(row.count);
  if (row.onFold) return { half: !folded, copies: Array.from({ length: count }, () => false) };
  const up = rightWayUp(row);
  const over = turnedOver(row);
  if (folded) return { half: false, copies: Array.from({ length: Math.max(up, over) }, () => false) };
  // In turn, one each way while both last.
  const turns: boolean[] = [];
  for (let i = 0; i < Math.max(up, over); i++) {
    if (i < up) turns.push(false);
    if (i < over) turns.push(true);
  }
  return { half: false, copies: turns };
}

/**
 * What a piece needs on a fabric has changed: takes away its copies from the first that has to be the other way over now, so
 * they're placed again. Left where they were, they'd stay the way over they are, and a pair could come out as two of the same.
 */
function takeWrongWayCopies(piece: paper.Layer, fabricId: string, was: LayoutNeeds, now: LayoutNeeds) {
  const from = now.copies.findIndex((over, i) => over !== was.copies[i]);
  if (from < 0) return;
  for (const copy of layoutCopies()) {
    if (copy.data.layoutCopyOf === piece.name && copy.data.layoutFabric === fabricId && copy.data.layoutCopyIndex >= from) copy.remove();
  }
  const fabric = settings.fabrics.find((f) => f.id === fabricId);
  const places = fabric?.placements[piece.name];
  if (fabric && places) fabric.placements[piece.name] = places.slice(0, from);
}

/** Folds a fabric along the grain, or opens it out. */
export function setFabricFolded(fabric: Fabric, folded: boolean) {
  recordLayoutCopyPlacements();
  for (const piece of getLayoutPieces()) {
    const row = getCutRow(piece, fabric.id);
    takeWrongWayCopies(piece, fabric.id, layoutNeeds(row, !!fabric.folded), layoutNeeds(row, folded));
  }
  fabric.folded = folded;
  syncLayoutCopies();
}

// ---- The fold edge: a straight side of the piece's outline ----

/** The piece's outline: its largest outline that it's cut on (a pattern with several sizes: the biggest of those shown). */
function findOutline(root: paper.Item): paper.Path | null {
  let best: paper.Path | null = null;
  for (const { path } of getCutOutlines(root, (item) => isInHalf(item, root) || !isShownIn(item, root))) {
    if (!best || Math.abs(path.area) > Math.abs(best.area)) best = path;
  }
  return best;
}

/** The outline of a piece, a copy (a layer) or an unfolded half (a group). */
export function getPieceOutline(root: paper.Item): paper.Path | null {
  return findOutline(root);
}

/** Inside an unfolded half (below `root`): not the piece's own outline. */
function isInHalf(item: paper.Item, root: paper.Item): boolean {
  for (let cur: paper.Item | null = item; cur && cur !== root && cur.className !== "Layer"; cur = cur.parent) {
    if (cur.data?.isLayoutHalf) return true;
  }
  return false;
}

/** The straight sides of an outline, each as long as it runs. */
function straightSides(outline: paper.Path): StraightRun[] {
  return straightRuns(outline).filter((run) => run.length > 1);
}

/** Whether a side takes in the outline's curve `index`. */
function sideHas(side: StraightRun, index: number): boolean {
  return side.first <= side.last ? index >= side.first && index <= side.last : index >= side.first || index <= side.last;
}

/** How far a point is from a side. */
function distanceToSide(side: { from: paper.Point; to: paper.Point }, pt: paper.Point): number {
  const along = side.to.subtract(side.from);
  const t = Math.max(0, Math.min(1, pt.subtract(side.from).dot(along) / Math.max(1e-9, along.dot(along))));
  return side.from.add(along.multiply(t)).getDistance(pt);
}

/** Whether all of the outline (give or take `slack`) is on one side of the line a side runs along, as it is of a fold (not of a dart). */
function isEdge(outline: paper.Path, side: StraightRun, slack = 2): boolean {
  const dir = side.to.subtract(side.from).normalize();
  let below = false;
  let above = false;
  const count = 120;
  for (let i = 0; i < count; i++) {
    const off = outline.getPointAt((outline.length * i) / count).subtract(side.from).cross(dir);
    if (off < -slack) below = true;
    if (off > slack) above = true;
  }
  return !(below && above);
}

/**
 * Whether a side of a piece's seam allowance runs along its stitching line, at the edge of the
 * piece: no allowance there, as on a fold. Its middle is looked at, as its ends can turn onto
 * the sides next to it.
 */
function hasNoAllowance(outline: paper.Path, side: StraightRun): boolean {
  if (!outline.data?.isSeamAllowance || side.length < 96 || !isEdge(outline, side)) return false;
  const stitch = resolveSeamSourcePath(outline);
  if (stitch === outline) return false;
  return [0.25, 0.5, 0.75].every((t) => {
    const pt = outline.localToGlobal(side.from.add(side.to.subtract(side.from).multiply(t)));
    return stitch.localToGlobal(stitch.getNearestPoint(stitch.globalToLocal(pt))).getDistance(pt) <= 1.5;
  });
}

/** How far in from a side a "place on fold" bracket is drawn, at most: two inches. */
const BRACKET_INSET_PX = 192;

/**
 * The open lines drawn on a piece that could be a "place on fold" bracket. One in the grainline counts: Split can take
 * a bracket as the grainline, as it runs the same way.
 */
function openLines(layer: paper.Layer): paper.Path[] {
  return (layer.getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed }) as paper.Path[]).filter((path) => {
    if (path.segments.length < 3 || isInHalf(path, layer) || !isShownIn(path, layer)) return false;
    for (let cur: paper.Item | null = path; cur && cur !== layer; cur = cur.parent) {
      if (cur.data?.isHelper || isSetAside(cur)) return false;
    }
    return true;
  });
}

/**
 * The "place on fold" bracket drawn beside a side: an open line with a long stretch running along the
 * side, a little in from it, and ends that turn out to reach it (the bracket's legs, often with
 * arrowheads). Given as that stretch, or null when there's none.
 */
function foldBracketBeside(side: { from: paper.Point; to: paper.Point }, lines: paper.Path[]): StraightRun | null {
  const along = side.to.subtract(side.from);
  const dir = along.normalize();
  const span = along.length;
  const offLine = (pt: paper.Point) => Math.abs(pt.subtract(side.from).cross(dir));
  for (const line of lines) {
    if (![line.firstSegment.point, line.lastSegment.point].every((end) => distanceToSide(side, end) <= 16)) continue;
    const beside = straightRuns(line).find((run) => {
      if (run.length < 48) return false;
      const runDir = run.to.subtract(run.from).normalize();
      if (Math.abs(runDir.cross(dir)) > Math.sin((5 * Math.PI) / 180)) return false;
      const mid = run.from.add(run.to).divide(2);
      const t = mid.subtract(side.from).dot(dir);
      const inset = offLine(mid);
      return t > 0 && t < span && inset >= 16 && inset <= BRACKET_INSET_PX;
    });
    if (beside) return beside;
  }
  return null;
}

/** The long side of the "place on fold" bracket the pattern has drawn by a piece's fold, or null when it has none. */
export function getFoldBracket(layer: paper.Layer, fold: { a: paper.Point; b: paper.Point }): { a: paper.Point; b: paper.Point } | null {
  const run = foldBracketBeside({ from: fold.a, to: fold.b }, openLines(layer));
  return run && { a: run.from.clone(), b: run.to.clone() };
}

/**
 * Guesses the fold: the straight side with a "place on fold" bracket drawn beside it, or nearest
 * a "fold" label beside it (not the cutting note in the middle of the piece); otherwise a side
 * with no seam allowance, then one running the same way as the grainline; otherwise the longest
 * straight side. One that cuts through the piece is unlikely: the whole piece is to one side of its fold.
 */
function guessFoldSide(layer: paper.Layer, outline: paper.Path): StraightRun | null {
  const edges = edgeLines(layer, pieceLines(layer).map(({ side }) => side));
  // When the piece's own outline can't be put together, the largest there is can be the box round its name.
  const whole = getLayerContentBounds(layer, true);
  const isInnerBox = edges.length > 0 && !!whole && outline.bounds.width * outline.bounds.height < whole.width * whole.height * 0.25;
  const ofOutline = isInnerBox ? [] : straightSides(outline);
  const sides = [...ofOutline, ...edges];
  if (sides.length === 0) return null;
  const foldTexts = (layer.getItems({ match: (i: paper.Item) => i.className === "PointText" }) as paper.PointText[])
    .filter((txt) => isFoldLabel(txt.content))
    .map((txt) => txt.bounds.center);
  const lines = openLines(layer);
  const grainAngle = getLayerGrainInfo(layer).axisAngle;
  const longest = Math.max(...sides.map((s) => s.length));
  const score = (side: StraightRun) => {
    // Nearer a label scores higher, so a label between two sides goes with the nearer one.
    const reach = Math.max(96, side.length * 0.15);
    const nearest = Math.min(Infinity, ...foldTexts.map((pt) => distanceToSide(side, pt)));
    const near = nearest <= reach ? 2 + (1 - nearest / reach) : 0;
    let along = false;
    if (grainAngle !== null) {
      let diff = Math.abs(((side.to.subtract(side.from).angle - grainAngle) % 180 + 180) % 180);
      if (diff > 90) diff = 180 - diff;
      along = diff <= 5;
    }
    // A fold has no seam allowance, so a side without any is likely it.
    const bare = ofOutline.includes(side) && hasNoAllowance(outline, side) ? 1.5 : 0;
    const bracket = foldBracketBeside(side, lines) ? 3 : 0;
    const through = ofOutline.includes(side) && !isEdge(outline, side, PAST_EDGE) ? 1 : 0;
    return near + bracket + bare + (along ? 1 : 0) - through + (side.length / longest) * 0.5;
  };
  return sides.reduce((a, b) => (score(b) > score(a) ? b : a));
}

/**
 * The straight lines of a piece, each with the item it's on: its outline's sides and any other
 * straight line drawn on it (not its grainline). Any of them can be its fold. Only the ones that can be
 * seen, unless `withHidden` asks for those on layers that are turned off too.
 */
function pieceLines(layer: paper.Layer, withHidden = false): { item: paper.Item; side: StraightRun }[] {
  const lines: { item: paper.Item; side: StraightRun }[] = [];
  const outline = findOutline(layer);
  const onOutline = (pt: paper.Point) => !!outline && outline.getNearestPoint(pt).getDistance(pt) < 0.5;
  for (const { item, path } of getPieceShapes(layer)) {
    if (item.data?.isNotch || isInHalf(item, layer)) continue;
    if (!withHidden && !(isShownIn(item, layer) && isDrawn(item, layer))) continue;
    const parts = path.className === "CompoundPath" ? (path.children as paper.Path[]) : [path as paper.Path];
    for (const part of parts) {
      const owner = path.className === "CompoundPath" ? part : item;
      for (const side of straightSides(part)) lines.push({ item: owner, side });
      const gap = openSide(part);
      if (gap && onOutline(gap.from.add(gap.to).divide(2))) lines.push({ item: owner, side: gap });
    }
  }
  return lines;
}

/**
 * The side an outline drawn open leaves out (often its fold, which some patterns don't draw):
 * from its last point back to its first, as the curve that would close it. Null for a closed path.
 */
function openSide(path: paper.Path): StraightRun | null {
  if (path.closed || path.segments.length < 3) return null;
  const from = path.lastSegment.point;
  const to = path.firstSegment.point;
  const length = from.getDistance(to);
  if (length < 96) return null;
  const index = path.curves.length;
  return { length, from: from.clone(), to: to.clone(), first: index, last: index };
}

/** How far past a piece's edge something drawn on it can reach, in pattern units: an arrowhead, or the width of a line. */
const PAST_EDGE = 6;

/**
 * The lines that are an edge of the piece: an inch long or more, with everything drawn on it to one side. A fold
 * drawn on its own, with gaps where the other lines stop short of it, isn't in the outline that's put together.
 * None when the cutting line has been set: only its own sides are the piece's edges then.
 */
function edgeLines(layer: paper.Layer, lines: readonly StraightRun[]): StraightRun[] {
  const long = lines.filter((l) => l.from.getDistance(l.to) >= 96);
  const shapes = getPieceShapes(layer).filter(({ item }) => isShownIn(item, layer));
  if (long.length === 0 || shapes.some(({ item }) => item.data?.isCuttingLine)) return [];
  const points = shapes
    .filter(({ item }) => !item.data?.isNotch && !isInHalf(item, layer))
    .flatMap(({ path }) => (path.className === "CompoundPath" ? (path.children as paper.Path[]) : [path as paper.Path]))
    .flatMap((path) => path.curves.flatMap((c) => (c.isStraight() ? [c.point1, c.point2] : [0, 0.25, 0.5, 0.75, 1].map((t) => c.getPointAtTime(t)))));
  return long.filter(({ from, to }) => {
    const dir = to.subtract(from).normalize();
    let least = 0;
    let most = 0;
    for (const pt of points) {
      const off = (pt.x - from.x) * dir.y - (pt.y - from.y) * dir.x;
      least = Math.min(least, off);
      most = Math.max(most, off);
      if (least < -PAST_EDGE && most > PAST_EDGE) return false;
    }
    // Not when there's nothing on either side of it.
    return most - least > 2 * PAST_EDGE;
  });
}

/**
 * The fold picked for a piece (a line tapped on it), or null. When it was picked on a size that's turned
 * off since, it's the same side of a size that's shown.
 */
function pickedFold(layer: paper.Layer): StraightRun | null {
  const picked = pieceLines(layer, true).find(({ item, side }) => typeof item.data?.foldSide === "number" && sideHas(side, item.data.foldSide));
  if (!picked) return null;
  const { item, side } = picked;
  if (isShownIn(item, layer)) return side;
  const dir = side.to.subtract(side.from).normalize();
  let best = side;
  let bestDist = Infinity;
  for (const { side: other } of pieceLines(layer)) {
    // Another size's side can be much shorter, but not a scrap of a line.
    if (other.length < side.length / 2 || Math.abs(other.to.subtract(other.from).normalize().cross(dir)) > Math.sin((5 * Math.PI) / 180)) continue;
    const dist = distanceToSide(side, other.from) + distanceToSide(side, other.to);
    if (dist < bestDist) {
      best = other;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Each piece's fold, kept until the piece or the layers it shows change: working it out looks at every
 * line of the piece, and laying out asks for it again for every copy.
 */
const foldMemo = new WeakMap<paper.Item, { key: string; fold: { a: paper.Point; b: paper.Point } | null }>();

/** Stands for a piece as it is: its fold and its copies are right for as long as this is the same. */
function pieceStamp(layer: paper.Layer): string {
  return `${[...hiddenLayersOn(layer)].join()}|${pageSizesKey()}|${layerStamp(layer)}`;
}

/** The piece's fold line (the line picked, or a guess), or null when it has no straight side. */
export function getFoldEdge(layer: paper.Group): { a: paper.Point; b: paper.Point } | null {
  // A copy's fold is its piece's, where the copy has it.
  if (isLayoutCopy(layer)) {
    const piece = pieceOfCopy(layer);
    const fold = piece && getFoldEdge(piece);
    const matrix = piece && fold && copyMatrix(piece, layer);
    return fold && matrix ? { a: matrix.transform(fold.a), b: matrix.transform(fold.b) } : null;
  }
  if (!(layer instanceof paperScope!.Layer)) return null;
  const key = pieceStamp(layer);
  const kept = foldMemo.get(layer);
  if (kept && kept.key === key) return kept.fold && { a: kept.fold.a.clone(), b: kept.fold.b.clone() };
  let side = pickedFold(layer);
  if (!side) {
    const outline = findOutline(layer);
    side = outline ? guessFoldSide(layer, outline) : null;
  }
  const fold = side ? { a: side.from.clone(), b: side.to.clone() } : null;
  foldMemo.set(layer, { key, fold });
  return fold && { a: fold.a.clone(), b: fold.b.clone() };
}

/** Keeps a piece's cutting as the person's: its rows as they are (a guess too), looked at. Its copies stay where they are. */
export function confirmCutting(layer: paper.Layer) {
  layer.data = { ...layer.data, cutting: { ...getCutting(layer), confirmed: true } };
}

/** Keeps the guessed fold as the picked one, so it stays the fold whatever else changes. */
export function keepGuessedFold(layer: paper.Layer) {
  foldMemo.delete(layer);
  if (pickedFold(layer)) return;
  const outline = findOutline(layer);
  const guess = outline ? guessFoldSide(layer, outline) : null;
  if (!guess) return;
  const line = pieceLines(layer).find(({ side }) => side.first === guess.first && side.from.getDistance(guess.from) < 1e-6);
  if (line) line.item.data = { ...line.item.data, foldSide: guess.first };
}

/** Whether the piece's fold was picked (a line tapped on it), not guessed. */
export function isFoldPicked(layer: paper.Layer): boolean {
  return pickedFold(layer) !== null;
}

/**
 * The straight lines of a piece an inch long or more, with whether each is a side of its outline
 * (it can be the fold) or a line inside it (it can be the grainline). Not ones that are hidden.
 */
export function getStraightLines(layer: paper.Layer): { a: paper.Point; b: paper.Point; outline: boolean }[] {
  const outline = findOutline(layer);
  const onOutline = (pt: paper.Point) => !!outline && outline.getNearestPoint(pt).getDistance(pt) < 0.5;
  const sides = pieceLines(layer).map(({ side }) => side);
  const edges = new Set(edgeLines(layer, sides));
  const lines = sides.map((side) => ({ a: side.from.clone(), b: side.to.clone(), outline: edges.has(side) || (onOutline(side.from) && onOutline(side.to)) }));
  const inside = joinInLine(lines.filter((l) => !l.outline && l.a.getDistance(l.b) >= SHORTEST_PART));
  return [...lines.filter((l) => l.outline), ...inside].filter((l) => l.a.getDistance(l.b) >= 96);
}

/** Lines shorter than this aren't joined to others in line with them. */
const SHORTEST_PART = 32;

/** Whether a side is a line from `getStraightLines`. */
function isSameLine(side: StraightRun, { a, b }: { a: paper.Point; b: paper.Point }): boolean {
  return side.from.isClose(a, 1e-6) && side.to.isClose(b, 1e-6);
}

/** Whether a side is one of the parts a line from `getStraightLines` was joined from. */
function isPartOf(side: StraightRun, line: { a: paper.Point; b: paper.Point }): boolean {
  const { a, b } = line;
  const dir = b.subtract(a).normalize();
  const length = a.getDistance(b);
  if (side.from.getDistance(side.to) < SHORTEST_PART) return false;
  return [side.from, side.to].every((pt) => {
    const along = pt.subtract(a).dot(dir);
    return Math.abs(pt.subtract(a).cross(dir)) <= 12 && along >= -1 && along <= length + 1;
  });
}

/**
 * Lines inside a piece that run on from each other along one line, made one: a grainline printed
 * in two halves with the piece's name between them. Up to four inches apart, and an eighth of an inch
 * to one side (printing doesn't keep them quite in line).
 */
function joinInLine<T extends { a: paper.Point; b: paper.Point }>(lines: T[]): T[] {
  const left = [...lines];
  const joined: T[] = [];
  while (left.length > 0) {
    const line = { ...left.shift()! };
    for (let i = 0; i < left.length; i++) {
      const other = left[i];
      const dir = line.b.subtract(line.a).normalize();
      const otherDir = other.b.subtract(other.a).normalize();
      const offLine = (pt: paper.Point) => Math.abs(pt.subtract(line.a).cross(dir));
      if (Math.abs(dir.cross(otherDir)) > Math.sin((2 * Math.PI) / 180) || offLine(other.a) > 12 || offLine(other.b) > 12) continue;
      const at = (pt: paper.Point) => pt.subtract(line.a).dot(dir);
      const ends = [0, at(line.b), at(other.a), at(other.b)];
      const lo = Math.min(...ends);
      const hi = Math.max(...ends);
      const gap = hi - lo - line.a.getDistance(line.b) - other.a.getDistance(other.b);
      if (gap > 384) continue;
      line.a = line.a.add(dir.multiply(lo));
      line.b = line.a.add(dir.multiply(hi - lo));
      left.splice(i, 1);
      i = -1;
    }
    joined.push(line);
  }
  return joined;
}

/** Clears any picked fold edge on `layer`. */
export function clearFoldEdge(layer: paper.Layer): void {
  foldMemo.delete(layer);
  for (const { item } of pieceLines(layer, true)) {
    if (item.data?.foldSide !== undefined) {
      const data = { ...item.data };
      delete data.foldSide;
      item.data = data;
    }
  }
}

/**
 * Makes the straight line of the piece nearest `pt` (within `tolerance`) its fold: a side of its
 * outline, or a fold line drawn on it. Returns false when there's no straight line there. With `on`, a line
 * from `getStraightLines`, it's that line however far away it is (or the nearest part of one drawn in parts).
 */
export function setFoldEdgeAt(layer: paper.Layer, pt: paper.Point, tolerance: number, on?: { a: paper.Point; b: paper.Point }): boolean {
  foldMemo.delete(layer);
  let lines = pieceLines(layer);
  if (on) {
    // The line itself, or its parts when it was joined from some.
    const whole = lines.filter(({ side }) => isSameLine(side, on));
    lines = whole.length > 0 ? whole : lines.filter(({ side }) => isPartOf(side, on));
  }
  let best: { item: paper.Item; side: StraightRun } | null = null;
  let bestDist = on ? Infinity : tolerance;
  for (const line of lines) {
    const d = distanceToSide(line.side, pt);
    if (d <= bestDist) {
      best = line;
      bestDist = d;
    }
  }
  if (!best) return false;
  clearFoldEdge(layer);
  best.item.data = { ...best.item.data, foldSide: best.side.first };
  return true;
}

// ---- The copies ----

/** What a copy is made of: the piece's own items, and its other half if it's unfolded. */
function copySource(layer: paper.Layer): paper.Item[] {
  return layer.children.filter((c) => c.name !== "fabricBoundary" && !c.data?.isHelper && !isSetAside(c));
}

/** Reflection across the line through a and b. */
function reflectionAcross(a: paper.Point, b: paper.Point): paper.Matrix {
  const angle = (b.subtract(a).angle * Math.PI) / 180;
  const cos2 = Math.cos(2 * angle);
  const sin2 = Math.sin(2 * angle);
  return new paperScope!.Matrix(cos2, sin2, sin2, -cos2, a.x - (cos2 * a.x + sin2 * a.y), a.y - (sin2 * a.x - cos2 * a.y));
}

/** The other half of a piece cut on the fold, not in the project: the piece turned over its fold. Null with no fold. */
function makeHalf(layer: paper.Layer): paper.Group | null {
  const fold = getFoldEdge(layer);
  if (!fold) return null;
  const half = new paperScope!.Group({ insert: false });
  for (const item of copySource(layer)) half.addChild(item.clone({ insert: false }));
  half.transform(reflectionAcross(fold.a, fold.b));
  return half;
}

/**
 * Where a copy goes on the fabric until it's placed, from the fabric's corner: in a row along its
 * top, turned over when it's mirrored. Fit on fabric puts them where they go.
 */
function defaultCopyMatrix(bounds: paper.Rectangle, index: number, mirrored: boolean, top: number): paper.Matrix {
  return new paperScope!.Matrix()
    .translate(index * (bounds.width + COPY_GAP_PX) - bounds.left, top - bounds.top)
    .append(mirrored ? new paperScope!.Matrix().scale(-1, 1, bounds.center) : new paperScope!.Matrix());
}

/** What a copy was made from, to tell whether it's still right (see isStillRight). */
interface CopySource {
  /** Its piece then (see pieceStamp). */
  piece: string;
  /** Whether it was opened out. */
  half: boolean;
  /** Where the fabric said it goes, or null when it wasn't placed yet. */
  placement: number[] | null;
  /** What paper.js lets go of once anything in the copy changes: another one, and the copy's been moved or changed since. */
  untouched: unknown;
}
const copySources = new WeakMap<paper.Item, CopySource>();

/** What a copy was made from, if it's just as it was made. */
function untouchedSource(copy: paper.Group): CopySource | null {
  const source = copySources.get(copy);
  return source && source.untouched === partMemo(copy.project, copy) ? source : null;
}

/** A placement as it's kept. */
const roundedPlacement = (values: readonly number[]) => values.map((v) => Math.round(v * 1e6) / 1e6);

/** Each piece's stamp, worked out once while the pieces stay as they are. */
function pieceStamps(): (piece: paper.Layer) => string {
  const stamps = new Map<paper.Layer, string>();
  return (piece) => {
    let stamp = stamps.get(piece);
    if (stamp === undefined) stamps.set(piece, (stamp = pieceStamp(piece)));
    return stamp;
  };
}

/**
 * A copy of a piece on a fabric: the piece's items (and its other half, opened out) where the
 * fabric's placement says, or at `top` in a row along the fabric. Put in `into`, at `at`; returns the
 * copy, and the room it takes down the row (none when it's placed already).
 */
function addCopy(layer: paper.Layer, fabric: Fabric, corner: paper.Point, into: paper.Group, at: number, index: number, mirrored: boolean, half: boolean, top: number): { copy: paper.Group; height: number } | null {
  const pieceBounds = getLayerContentBounds(layer);
  if (!pieceBounds) return null;
  const other = half ? makeHalf(layer) : null;
  // Opened out, the copy takes the room of both halves.
  const bounds = other ? pieceBounds.unite(other.bounds) : pieceBounds;
  const stored = fabric.placements[layer.name]?.[index];
  const anchor = pieceAnchor(layer);
  const local = stored && anchor
    ? new paperScope!.Matrix(stored).append(new paperScope!.Matrix().translate(anchor.multiply(-1)))
    : defaultCopyMatrix(bounds, index, mirrored, top);
  const matrix = new paperScope!.Matrix().translate(corner).append(local);
  const copy = new paperScope!.Group({ insert: false });
  copy.name = t("Edit.layoutCopyName").replace("{name}", layer.name).replace("{n}", String(index + 1));
  // The corner it was placed from, so where it is can be kept though the pattern changes size.
  copy.data = { isLayoutCopy: true, layoutCopyOf: layer.name, layoutCopyIndex: index, layoutFabric: fabric.id, layoutCorner: [corner.x, corner.y] };
  for (const item of copySource(layer)) copy.addChild(item.clone({ insert: false }));
  if (other) {
    other.data = { isLayoutCopy: true, isLayoutHalf: true };
    copy.addChild(other);
  }
  copy.transform(matrix);
  into.insertChild(at, copy);
  return { copy, height: stored ? 0 : bounds.height };
}

/** A piece's place: the first point of its outline (in global coordinates). */
function pieceAnchor(piece: paper.Layer): paper.Point | null {
  const entries = collectReferenceEntries(copySource(piece));
  const primary = entries.find((e) => e.key.startsWith("P:") && e.points.length >= 3 && nonCollinearIndices(e.points) !== null);
  if (primary) return primary.points[0];
  const geom = entries.find((e) => e.key !== "I") ?? entries[0];
  return geom?.points[0] ?? null;
}

/** Goes up each time the copies are made again, so what's drawn from them knows to be drawn again too. */
let copiesVersion = 0;
export function layoutCopiesVersion(): number {
  return copiesVersion;
}

/** Makes another fabric the one laid out: its settings in the top bar, and Fit on fabric fits its copies. */
export function setActiveFabric(id: string) {
  if (!paperScope?.project || id === settings.activeFabricId) return;
  if (!settings.fabrics.some((f) => f.id === id)) return;
  settings.activeFabricId = id;
}

/** Turns copies over (left to right, or top to bottom) or a quarter turn clockwise, about the middle of them all, as one step. */
export function turnCopies(copies: paper.Group[], how: "over" | "upsideDown" | "quarter") {
  const center = boundsOfCopies(copies)?.center;
  if (!center) return;
  pushHistory();
  for (const copy of copies) {
    if (how === "quarter") copy.rotate(90, center);
    else copy.scale(how === "over" ? -1 : 1, how === "over" ? 1 : -1, center);
  }
  recordLayoutCopyPlacements();
}

/** Whether the fabrics are shown beside the pattern (they can be hidden while tracing). */
function fabricsShown(): boolean {
  return settings.showFabrics !== false;
}

/**
 * Shows the copies each fabric laid out needs, unless the fabrics are hidden. Those whose piece has
 * changed are made afresh from it (so changes to it carry over); the rest stay. Where the copies
 * are now is kept first, unless the fabrics say where they go (after going back a step).
 */
export function syncLayoutCopies({ recordFirst = true } = {}) {
  if (!paperScope?.project) return;
  moveLegacyLayoutData();
  if (recordFirst) recordLayoutCopyPlacements();
  copyEveryPiece();
  moveMarkingsWithFabrics();
  if (showLayoutCopies()) copiesVersion++;
}

/** The fabric a marking was drawn on, and where that fabric's corner was when the marking was last put in its place. */
interface MarkingFabric {
  id: string;
  x: number;
  y: number;
}

/** What's drawn over the pattern in Project, item by item. */
function markings(): paper.Item[] {
  return (paperScope?.project?.layers ?? []).filter(isMarkingsLayer).flatMap((l) => l.children);
}

/**
 * Keeps what was drawn on a fabric in Project in its place on it, when the fabric's moved over
 * because the pattern's changed size.
 */
function moveMarkingsWithFabrics() {
  for (const item of markings()) {
    const on = item.data?.onFabric as MarkingFabric | undefined;
    const fabric = on && pageFabrics().find((f) => f.id === on.id);
    if (!on || !fabric) continue;
    const corner = fabricOrigin(fabric);
    if (corner.x === on.x && corner.y === on.y) continue;
    // Moved off the fabric by hand, onto the pattern: it's the pattern's now.
    if (item.bounds.center.x < on.x - PAGE_GAP_PX / 2) {
      item.data = { ...item.data, onFabric: undefined };
      continue;
    }
    item.translate(corner.subtract([on.x, on.y]));
    item.data = { ...item.data, onFabric: { id: on.id, x: corner.x, y: corner.y } };
  }
}

/** Fit on fabric is starting: the fabric is laid out from now on, with the copies it needs (pieces added since too). */
export function startLayingOut() {
  activeFabric().laidOut = true;
  syncLayoutCopies();
}

/** Whether a copy is as it would be made now: its piece hasn't changed, and it's where its fabric says. */
function isStillRight(copy: paper.Group, fabrics: readonly Fabric[], stampOf: (piece: paper.Layer) => string): boolean {
  const source = untouchedSource(copy);
  const fabric = fabrics.find((f) => f.id === copy.data.layoutFabric);
  const piece = pieceOfCopy(copy);
  if (!source || !fabric || !piece || piece.visible === false) return false;
  const index = copy.data.layoutCopyIndex as number;
  const needs = layoutNeeds(getCutRow(piece, fabric.id), !!fabric.folded);
  const placement = fabric.placements[piece.name]?.[index];
  if (index >= needs.copies.length || source.half !== needs.half || !placement || !source.placement) return false;
  return JSON.stringify(roundedPlacement(placement)) === JSON.stringify(source.placement) && source.piece === stampOf(piece);
}

/** Puts the copies of every fabric laid out (with a page) in the Background layer, and takes out any others. True when that changed something. */
function showLayoutCopies(): boolean {
  const fabrics = fabricsShown() ? pageFabrics().filter(isLaidOut) : [];
  // The group (and the Background layer) only when there's something to put in it.
  const into = layoutCopiesGroup(fabrics.length > 0);
  if (!into) return false;
  const stampOf = pieceStamps();
  let changed = false;
  const kept = new Map<string, paper.Group>();
  for (const copy of layoutCopies()) {
    if (isStillRight(copy, fabrics, stampOf)) kept.set(copyKey(copy), copy);
    else {
      copy.remove();
      changed = true;
    }
  }
  let at = 0;
  for (const fabric of fabrics) {
    const corner = fabricOrigin(fabric);
    at = addFabricCopies(fabric, corner, into, at, stampOf, (key) => {
      const copy = kept.get(key);
      if (!copy) {
        changed = true;
        return null;
      }
      // The fabric's further over, or nearer, now the pattern's changed size.
      const [x, y] = copy.data.layoutCorner as [number, number];
      if (x !== corner.x || y !== corner.y) {
        shiftCopy(copy, corner.subtract([x, y]));
        copy.data.layoutCorner = [corner.x, corner.y];
        changed = true;
      }
      return copy;
    });
  }
  return changed;
}

/**
 * A fabric's copies, into `into` from `at` on; returns where the next goes. Copies not placed yet go
 * in a row for each piece, down the fabric. `keptCopy` gives one that's there already and still right.
 */
function addFabricCopies(fabric: Fabric, corner: paper.Point, into: paper.Group, at: number, stampOf: (piece: paper.Layer) => string, keptCopy: (key: string) => paper.Group | null): number {
  const folded = !!fabric.folded;
  let top = 0;
  for (const layer of getLayoutPieces()) {
    if (layer.visible === false) continue;
    const needs = layoutNeeds(getCutRow(layer, fabric.id), folded);
    let height = 0;
    needs.copies.forEach((mirrored, index) => {
      let copy = keptCopy(copyKey({ data: { layoutFabric: fabric.id, layoutCopyOf: layer.name, layoutCopyIndex: index } }));
      if (copy && into.children[at] !== copy) into.insertChild(at, copy);
      const placement = fabric.placements[layer.name]?.[index];
      if (!copy) {
        const added = addCopy(layer, fabric, corner, into, at, index, mirrored, needs.half, top);
        if (!added) return;
        copy = added.copy;
        height = Math.max(height, added.height);
      }
      copySources.set(copy, { piece: stampOf(layer), half: needs.half, placement: placement ? roundedPlacement(placement) : null, untouched: partMemo(copy.project, copy) });
      at++;
    });
    top += height + (needs.copies.length ? COPY_GAP_PX : 0);
  }
  return at;
}

// ---- The layout in the saved pattern ----

import { readPatternBlock } from "@/lib/pattern-block";
import { isSetAside } from "./original-lines";

/**
 * Gets the pattern ready to save with its layout: for each fabric laid out with a size, a layer
 * beside the pattern with its outline (and fold) and its copies, so the projector shows the
 * layout and the fabric can be lined up with it. Each copy notes the matrix from its piece, so
 * it's saved as a <use> of the piece (and its other half as another); each fabric notes its name
 * and page (see io.ts). Returns what undoes it.
 */
export function addLayoutForSaving(): () => void {
  if (!paperScope?.project) return () => {};
  const project = paperScope.project;
  const scope = paperScope;
  recordLayoutCopyPlacements();
  const stampOf = pieceStamps();
  const layers: paper.Layer[] = [];
  for (const fab of pageFabrics()) {
    const area = getFabricArea(fab);
    if (!area || !isLaidOut(fab)) continue;
    const fabric = new scope.Layer({ name: fabricName(fab.id), insert: false });
    const corner = fabricOrigin(fab);
    // A page: the fabric beside the pattern, where its copies are (patterns saved before put the pieces on it).
    fabric.data = { isLayoutFabric: true, isLayoutPage: true, layoutFabric: fab.id, page: [corner.x, corner.y, area.width, area.length] };
    const edge = new scope.Path.Rectangle({ point: corner, size: [area.width, area.length], insert: false });
    edge.strokeColor = new scope.Color("#2563eb");
    edge.strokeWidth = 2;
    edge.data = { isLayoutFabricEdge: true };
    fabric.addChild(edge);
    if (area.folded) {
      const fold = new scope.Path.Line({ from: corner, to: corner.add([0, area.length]), insert: false });
      fold.strokeColor = new scope.Color("#2563eb");
      fold.strokeWidth = 4;
      fold.dashArray = [12, 8];
      fabric.addChild(fold);
    }
    const copies = new scope.Group({ insert: false });
    addFabricCopies(fab, corner, copies, 0, stampOf, () => null);
    if (copies.children.length === 0) continue;
    for (const copy of copies.children) {
      const piece = pieceOfCopy(copy);
      const matrix = piece && copyMatrix(piece, copy as paper.Group);
      if (!piece || !matrix) continue;
      const half = copy.children.some((i) => i.data?.isLayoutHalf);
      // Finding the fold is slow, and only one that's opened out needs it.
      const fold = half ? getFoldEdge(piece) : null;
      copy.data = { ...copy.data, useMatrix: matrix.values, ...(fold ? { halfMatrix: matrix.appended(reflectionAcross(fold.a, fold.b)).values } : {}) };
    }
    fabric.addChildren(copies.removeChildren());
    project.insertLayer(layers.length, fabric);
    layers.push(fabric);
  }
  return () => {
    layers.forEach((l) => l.remove());
    syncLayoutCopies();
  };
}

/** The fabrics saved in an SVG (older patterns: the one fabric, as Main), or null. */
export function readLayoutMetadata(svg: string): { fabrics: Fabric[] } | null {
  const block = readPatternBlock(svg);
  if (block?.edit?.fabrics || block?.edit?.fabricDimensions) {
    return { fabrics: fabricsFromSaved(block.edit) };
  }
  return null;
}

/** The copies a pattern opened with, on each fabric's page, till the pieces are in (see takeImportedPlacements). */
let importedCopies: { fabric: string; page: paper.Rectangle; copies: { of: string; index: number; entries: ReferenceEntry[] }[] }[] = [];

/**
 * Takes a saved layout out of a pattern being opened: its fabrics and copies aren't pieces (they're
 * made afresh). A fabric saved as a page keeps its copies aside, to read where they are once the
 * pieces are in (takeImportedPlacements). For a pattern saved before, with the pieces moved onto
 * the fabric, returns the fabric's corner: the pieces go back from there.
 */
export function takeLayoutFromImport(root: paper.Item): paper.Point | null {
  const page = root.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutPage }).length > 0;
  const edge = root.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutFabricEdge })[0];
  const corner = edge && !page ? edge.bounds.topLeft.clone() : null;
  importedCopies = root
    .getItems({ match: (i: paper.Item) => !!i.data?.isLayoutPage && typeof i.data.layoutFabric === "string" })
    .flatMap((fabric) => {
      const fabricEdge = fabric.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutFabricEdge })[0];
      if (!fabricEdge) return [];
      const copies = fabric.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutCopy && !i.data.isLayoutHalf && typeof i.data.layoutCopyOf === "string" });
      return [{
        fabric: fabric.data.layoutFabric as string,
        page: fabricEdge.bounds.clone(),
        copies: copies.map((copy) => ({
          of: copy.data.layoutCopyOf as string,
          index: Number(copy.data.layoutCopyIndex),
          entries: collectReferenceEntries(copy.children?.length ? copy.children : [copy]),
        })),
      }];
    });
  root
    .getItems({ match: (i: paper.Item) => !!i.data?.isLayoutFabric || !!i.data?.isLayoutCopy })
    .forEach((i) => i.remove());
  return corner;
}

/**
 * Where the copies of a pattern just opened lie on their fabrics, read from the file: so a copy
 * moved or turned in another app (Inkscape, say) comes back where it was put. Those the file has
 * no copy for keep the places saved with the pattern. And notes which fabric each marking is on.
 */
export function takeImportedPlacements() {
  const found = importedCopies;
  importedCopies = [];
  const pieceCache = new Map<string, { entries: ReferenceEntry[]; anchor: paper.Point | null }>();
  for (const { fabric: id, page, copies } of found) {
    const fabric = settings.fabrics.find((f) => f.id === id);
    if (!fabric) continue;
    const corner = page.topLeft;
    // What was drawn on it stays on it (see moveMarkingsWithFabrics).
    for (const item of markings()) {
      if (page.expand(PAGE_GAP_PX).contains(item.bounds.center)) item.data = { ...item.data, onFabric: { id, x: corner.x, y: corner.y } satisfies MarkingFabric };
    }
    fabric.laidOut = true;
    for (const copy of copies) {
      const piece = getLayoutPieces().find((l) => l.name === copy.of) ?? null;
      if (!piece || !Number.isInteger(copy.index) || copy.index < 0) continue;
      let cached = pieceCache.get(piece.name);
      if (!cached) {
        cached = { entries: collectReferenceEntries(copySource(piece)), anchor: pieceAnchor(piece) };
        pieceCache.set(piece.name, cached);
      }
      const onPage = matrixFromEntries(cached.entries, copy.entries);
      if (!onPage || !cached.anchor) continue;
      const list = (fabric.placements[piece.name] ??= []);
      list[copy.index] = placementFrom(corner, onPage, cached.anchor).values;
    }
  }
}

/** A copy's place as kept: from its piece's first point to the fabric's corner, so it holds wherever the pattern is. */
function placementFrom(corner: paper.Point, onPage: paper.Matrix, anchor: paper.Point): paper.Matrix {
  return new paperScope!.Matrix().translate(corner.multiply(-1)).append(onPage).append(new paperScope!.Matrix().translate(anchor));
}

interface ReferenceEntry {
  key: string;
  points: paper.Point[];
}

/** Global reference points for every item in `items` in deterministic clone order. */
function collectReferenceEntries(items: paper.Item[]): ReferenceEntry[] {
  const entries: ReferenceEntry[] = [];
  const walk = (item: paper.Item) => {
    if (item.name === "fabricBoundary" || item.data?.isHelper || item.data?.isLayoutHalf || item.clipMask) return;
    if (item.className === "Path") {
      const path = item as paper.Path;
      if (path.segments.length > 0) {
        entries.push({
          key: `P:${path.segments.length}`,
          points: path.segments.map((seg) => path.localToGlobal(seg.point)),
        });
      }
    } else if (item.className === "Shape") {
      const shape = item as paper.Shape;
      const { width, height } = shape.size;
      if (width > 0 && height > 0) {
        const hw = width / 2;
        const hh = height / 2;
        entries.push({
          key: "S",
          points: [
            shape.localToGlobal(new paperScope!.Point(-hw, -hh)),
            shape.localToGlobal(new paperScope!.Point(hw, -hh)),
            shape.localToGlobal(new paperScope!.Point(-hw, hh)),
          ],
        });
      }
    } else if (item.className === "PointText" || item.className === "Raster") {
      entries.push({
        key: "I",
        points: [
          item.localToGlobal(new paperScope!.Point(0, 0)),
          item.localToGlobal(new paperScope!.Point(10, 0)),
          item.localToGlobal(new paperScope!.Point(0, 10)),
        ],
      });
    } else if (item.children) {
      for (const child of item.children) walk(child);
    }
  };
  for (const item of items) walk(item);
  return entries;
}

/**
 * Three points that aren't in a line, by index: the first, the one farthest from it,
 * and the one farthest from the line between them.
 */
function nonCollinearIndices(pts: paper.Point[]): [number, number, number] | null {
  if (pts.length < 3) return null;
  const p0 = pts[0];
  const i1 = pts.reduce((best, p, i) => (p.getDistance(p0) > pts[best].getDistance(p0) ? i : best), 0);
  const dir = pts[i1].subtract(p0);
  const off = (p: paper.Point) => Math.abs(dir.cross(p.subtract(p0)));
  const i2 = pts.reduce((best, p, i) => (off(p) > off(pts[best]) ? i : best), 0);
  return off(pts[i2]) > 1e-3 * Math.max(1, dir.length) ** 2 ? [0, i1, i2] : null;
}

/** Matrix taking matching piece reference entries to copy reference entries, or null when unmatched. */
function matrixFromEntries(pieceEntries: ReferenceEntry[], copyEntries: ReferenceEntry[]): paper.Matrix | null {
  // Fast path: first non-collinear path with 3+ points (matches historical segment selection).
  for (let i = 0; i < pieceEntries.length; i++) {
    const pe = pieceEntries[i];
    if (!pe.key.startsWith("P:") || pe.points.length < 3) continue;
    const indices = nonCollinearIndices(pe.points);
    if (!indices) continue;
    if (i < copyEntries.length && copyEntries[i].key === pe.key) {
      const ce = copyEntries[i];
      return matrixFrom(
        indices.map((k) => pe.points[k]),
        indices.map((k) => ce.points[k]),
      );
    }
    break;
  }

  const solveFlat = (srcEntries: ReferenceEntry[], dstEntries: ReferenceEntry[]): paper.Matrix | null => {
    if (srcEntries.length === 0 || srcEntries.length !== dstEntries.length) return null;
    if (!srcEntries.every((e, i) => e.key === dstEntries[i].key)) return null;
    const srcPts = srcEntries.flatMap((e) => e.points);
    const dstPts = dstEntries.flatMap((e) => e.points);
    const indices = nonCollinearIndices(srcPts);
    if (!indices) return null;
    return matrixFrom(
      indices.map((k) => srcPts[k]),
      indices.map((k) => dstPts[k]),
    );
  };

  // Shapes & multi-path pieces (e.g., 2-point open lines), excluding PointText/Raster.
  const geomMatrix = solveFlat(
    pieceEntries.filter((e) => e.key !== "I"),
    copyEntries.filter((e) => e.key !== "I"),
  );
  if (geomMatrix) return geomMatrix;

  // All entries including PointText/Raster (e.g., collinear paths plus a text label, or text-only pieces).
  const fullMatrix = solveFlat(pieceEntries, copyEntries);
  if (fullMatrix) return fullMatrix;

  // Fallback for a purely collinear straight-line piece with >= 2 distinct points.
  if (pieceEntries.length === copyEntries.length && pieceEntries.every((e, i) => e.key === copyEntries[i].key)) {
    const srcPts = pieceEntries.flatMap((e) => e.points);
    const dstPts = copyEntries.flatMap((e) => e.points);
    if (srcPts.length >= 2) {
      const p0 = srcPts[0];
      const i1 = srcPts.reduce((best, p, i) => (p.getDistance(p0) > srcPts[best].getDistance(p0) ? i : best), 0);
      const d0 = dstPts[0];
      const d1 = dstPts[i1];
      if (p0.getDistance(srcPts[i1]) > 1e-6 && d0.getDistance(d1) > 1e-6) {
        const sDir = srcPts[i1].subtract(p0);
        const dDir = d1.subtract(d0);
        return matrixFrom(
          [p0, srcPts[i1], p0.add(new paperScope!.Point(-sDir.y, sDir.x))],
          [d0, d1, d0.add(new paperScope!.Point(-dDir.y, dDir.x))],
        );
      }
    }
  }
  return null;
}

/** The matrix taking three points to three others. */
function matrixFrom(src: paper.Point[], dst: paper.Point[]): paper.Matrix | null {
  const [p0, p1, p2] = src;
  const det = (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y);
  if (Math.abs(det) < 1e-9) return null;
  const solve = (v0: number, v1: number, v2: number) => {
    const a = ((v1 - v0) * (p2.y - p0.y) - (v2 - v0) * (p1.y - p0.y)) / det;
    const c = ((p1.x - p0.x) * (v2 - v0) - (p2.x - p0.x) * (v1 - v0)) / det;
    return { a, c, t: v0 - a * p0.x - c * p0.y };
  };
  const x = solve(dst[0].x, dst[1].x, dst[2].x);
  const y = solve(dst[0].y, dst[1].y, dst[2].y);
  return new paperScope!.Matrix(x.a, y.a, x.c, y.c, x.t, y.t);
}

/**
 * Keeps where each copy is on the fabric, as the matrix from its piece to the copy, from the fabric's corner. A fabric
 * whose copies have moved is made as long as they need, unless its length was typed.
 */
export function recordLayoutCopyPlacements() {
  if (!paperScope?.project) return;
  const moved = new Set<Fabric>();
  const stampOf = pieceStamps();
  for (const copy of layoutCopies()) {
    const fabric = settings.fabrics.find((f) => f.id === copy.data.layoutFabric);
    const piece = pieceOfCopy(copy);
    if (!fabric || !piece) continue;
    const placement = placementOf(copy, piece, stampOf);
    if (!placement) continue;
    const placements = fabric.placements;
    const copies = [...(placements[piece.name] ?? [])];
    copies[copy.data.layoutCopyIndex] = placement;
    if (JSON.stringify(copies) === JSON.stringify(placements[piece.name])) continue;
    placements[piece.name] = copies;
    moved.add(fabric);
  }
  moved.forEach(fitFabricLength);
  if (moved.size > 0) copiesVersion++;
}

/** Where a copy is on its fabric, as it's kept (null when it can't be told). Neither it nor its piece changed, it's where it was put. */
function placementOf(copy: paper.Group, piece: paper.Layer, stampOf: (piece: paper.Layer) => string): number[] | null {
  const source = untouchedSource(copy);
  if (source?.placement && source.piece === stampOf(piece)) return [...source.placement];
  const onPage = copyMatrix(piece, copy);
  const anchor = pieceAnchor(piece);
  if (!onPage || !anchor) return null;
  const [x, y] = (copy.data.layoutCorner as number[] | undefined) ?? [0, 0];
  return roundedPlacement(placementFrom(new paperScope!.Point(x, y), onPage, anchor).values);
}

/** Where a copy is, as the matrix from its piece to it (null when it can't be told). */
function copyMatrix(piece: paper.Layer, copy: paper.Group): paper.Matrix | null {
  return matrixFromEntries(collectReferenceEntries(copySource(piece)), collectReferenceEntries(copy.children));
}

/**
 * Everywhere a piece shows, as matrices from the piece to each: the piece, and each of its copies
 * on the fabrics (with its other half, turned over its fold, when it's opened
 * out). A tap on any of them can be read as a tap on the piece.
 */
export function layoutPlaces(piece: paper.Layer): paper.Matrix[] {
  const own = new paperScope!.Matrix();
  if (!paperScope?.project) return [own];
  const fold = getFoldEdge(piece);
  const flip = fold ? reflectionAcross(fold.a, fold.b) : null;
  const places = [own];
  for (const copy of layoutCopies().filter((l) => l.data.layoutCopyOf === piece.name)) {
    const matrix = copyMatrix(piece, copy);
    if (!matrix) continue;
    places.push(matrix);
    if (flip && copy.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutHalf }).length > 0) places.push(matrix.appended(flip));
  }
  return places;
}

/**
 * Patterns laid out before the fabric was a page of its own moved the pieces onto the fabric, and
 * kept only their extra copies. Moves each fabric across once: where the piece itself lay (or
 * where it lay on that fabric, kept for when another was being laid out) becomes its first copy.
 * The pieces stay where they are now, which is where the copies' places are measured from.
 */
function copyEveryPiece() {
  for (const fabric of settings.fabrics) {
    if (fabric.copiesAll) continue;
    fabric.copiesAll = true;
    if (!isLaidOut(fabric)) continue;
    for (const piece of getLayoutPieces()) {
      if (!getCutRow(piece, fabric.id)) continue;
      const at = pieceAnchor(piece);
      if (!at) continue;
      const was = fabric.origins?.[piece.name];
      const first = new paperScope!.Matrix();
      if (was && fabric.id !== activeFabric().id) first.translate(new paperScope!.Point(was[0], was[1]).subtract(at));
      // Measured from the piece's first point now, not the pattern's corner.
      const fromAnchor = new paperScope!.Matrix().translate(at);
      fabric.placements[piece.name] = [first.values, ...(fabric.placements[piece.name] ?? [])]
        .map((values) => new paperScope!.Matrix(values).append(fromAnchor).values);
    }
    delete fabric.origins;
  }
}

/**
 * Patterns saved before cutting rows kept a piece's choice and where its copies were on the piece
 * (`data.layout`). Moves them across: the choice to its cutting rows, the copies to the main fabric.
 */
function moveLegacyLayoutData() {
  const main = settings.fabrics.find((f) => f.id === MAIN_FABRIC_ID) ?? settings.fabrics[0];
  for (const piece of getLayoutPieces()) {
    const legacy = piece.data?.layout as LegacyLayoutData | undefined;
    if (!legacy) continue;
    const cutting = getCutting(piece);
    const data = { ...piece.data };
    delete data.layout;
    piece.data = legacy.cut ? { ...data, cutting } : data;
    if (legacy.copies?.length && !main.placements[piece.name]) main.placements[piece.name] = legacy.copies;
  }
}
