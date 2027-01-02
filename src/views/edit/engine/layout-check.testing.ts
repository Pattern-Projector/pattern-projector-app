/**
 * Checks what Fit on fabric did against what must be true of any layout: every piece there as many times as it's cut and the
 * right way round, on the fabric, on grain, on the fold, apart from the others, and still there when the copies are made
 * again. It works each out from the lines drawn, not with the layout's own helpers where they could be what's wrong.
 */
import fs from "node:fs";
import { autofitPieces, boundsOfCopies, cutShapes, fabricOrigin, getFabricArea, getLayoutSummary, getPieceShapes, isPageFrame, isShownIn } from "./layout";
import { getCutRow, getFoldEdge, getLayoutPieces, layoutNeeds, pieceOfCopy, syncLayoutCopies } from "./layout-copies";
import { activeFabric, layoutCopies, paperScope } from "./state";

/** How far off something can be, in pattern units, before it's wrong: about a sixteenth of an inch. */
const SLACK = 6;
/** How far off grain a piece can be, in degrees. */
const GRAIN_SLACK = 0.5;
/** The distance between the rows two pieces are compared along. */
const ROW = 4;

type Ring = { x: number; y: number }[];

/** A path as points, close enough together to follow its curves, and no closer than there's a use for. */
function ringOf(path: paper.Path): Ring {
  const ring: Ring = [];
  for (const c of path.curves) {
    const steps = c.hasHandles() ? Math.max(1, Math.ceil(c.length / 12)) : 1;
    for (let i = 0; i < steps; i++) {
      const pt = c.getPointAtTime(i / steps);
      const last = ring[ring.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 2) ring.push(pt);
    }
  }
  if (!path.closed && path.lastSegment) ring.push(path.lastSegment.point);
  return ring;
}

/** The shapes a copy is laid out by, from the fabric's corner. */
function ringsOf(copy: paper.Group, corner: paper.Point): Ring[] {
  return cutShapes(copy).map((path) => ringOf(path).map((p) => ({ x: p.x - corner.x, y: p.y - corner.y })));
}

const boxOf = (rings: Ring[]) => {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const ring of rings) for (const { x, y } of ring) {
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y);
  }
  return box;
};

/** Where a piece is on the fabric: along each row, the stretches that are inside any of its rings. Rows are the same for every piece. */
function rowsOf(rings: Ring[]): Map<number, [number, number][]> {
  const rows = new Map<number, [number, number][]>();
  for (const ring of rings) {
    const crossings = new Map<number, number[]>();
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      for (let row = Math.ceil(Math.min(a.y, b.y) / ROW); row * ROW < Math.max(a.y, b.y); row++) {
        const x = a.x + ((row * ROW - a.y) * (b.x - a.x)) / (b.y - a.y);
        const at = crossings.get(row);
        if (at) at.push(x);
        else crossings.set(row, [x]);
      }
    });
    for (const [row, at] of crossings) {
      at.sort((p, q) => p - q);
      const spans = rows.get(row) ?? [];
      for (let i = 0; i + 1 < at.length; i += 2) spans.push([at[i], at[i + 1]]);
      rows.set(row, spans);
    }
  }
  return rows;
}

/** How much two pieces lie over each other, in square inches. Not where they only touch. */
function overlapOf(a: ReturnType<typeof rowsOf>, b: ReturnType<typeof rowsOf>): number {
  let area = 0;
  for (const [row, spans] of a) for (const [lo, hi] of b.get(row) ?? []) for (const [from, to] of spans) {
    const width = Math.min(to, hi) - Math.max(from, lo);
    if (width > SLACK) area += width * ROW;
  }
  return area / 96 ** 2;
}

/** Points along a piece's edges, sorted into squares `size` across, so the ones near a place are quick to find. */
function edgePoints(rings: Ring[], size: number): Map<string, Ring> {
  const squares = new Map<string, Ring>();
  for (const ring of rings) ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
    for (let s = 0; s < steps; s++) {
      const p = { x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps };
      const key = `${Math.floor(p.x / size)},${Math.floor(p.y / size)}`;
      const square = squares.get(key);
      if (square) square.push(p);
      else squares.set(key, [p]);
    }
  });
  return squares;
}

/** Whether two pieces' edges come nearer each other than `least`. The squares are `least` across or more. */
function areNearer(a: Map<string, Ring>, b: Map<string, Ring>, least: number): boolean {
  for (const [key, points] of a) {
    const [x, y] = key.split(",").map(Number);
    const near: Ring = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) near.push(...(b.get(`${x + dx},${y + dy}`) ?? []));
    if (near.length > 0 && points.some((p) => near.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < least))) return true;
  }
  return false;
}

/** Which way a grainline runs, from the longest straight line drawn in it. Null when the piece has none. */
function grainOf(root: paper.Group): { angle: number; oneWay: boolean } | null {
  const grain = root.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline && isShownIn(i, root) })[0];
  const lines = (grain?.getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).segments.length === 2 }) ?? []) as paper.Path[];
  if (lines.length === 0) return null;
  const line = lines.reduce((a, b) => (b.length > a.length ? b : a));
  const angle = line.lastSegment.point.subtract(line.firstSegment.point).angle;
  const arrows = grain.data.grainlineArrows as string | undefined;
  return { angle: arrows === "start" ? angle + 180 : angle, oneWay: arrows === "start" || arrows === "end" };
}

/** Whether a grainline drawn at an angle goes down the piece (1) or up it (-1). To the right counts as down when it's level. */
function wayDown(angle: number): 1 | -1 {
  const [x, y] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  return (Math.abs(y) > 1e-3 ? y : x) < 0 ? -1 : 1;
}

/** Whether a copy is turned over from its piece, by the way round the same line goes. */
function isTurnedOver(piece: paper.Layer, copy: paper.Group): boolean | null {
  const areas = (root: paper.Item) => getPieceShapes(root).flatMap(({ path }) => (path.className === "Path" && !path.data?.isNotch ? [(path as paper.Path).area] : []));
  const [was, is] = [areas(piece), areas(copy)];
  const i = was.reduce((best, a, at) => (Math.abs(a) > Math.abs(was[best] ?? 0) ? at : best), 0);
  if (!was[i] || !is[i] || Math.abs(was[i]) < 100) return null;
  return Math.sign(was[i]) !== Math.sign(is[i]);
}

/** The share of a piece's lines that are outside the outline it's laid out by: a lot of them, and other pieces can be put on top of it. */
export function shareOutside(piece: paper.Layer): number {
  // Not the little ones: a line's never inside a letter, and there can be tens of thousands.
  const outlines = cutShapes(piece).filter((o) => o.bounds.width > 48 || o.bounds.height > 48);
  if (outlines.length === 0) return 0;
  let all = 0;
  let outside = 0;
  for (const { item, path } of getPieceShapes(piece)) {
    if (!isShownIn(item, piece)) continue;
    for (const part of path.className === "CompoundPath" ? (path.children as paper.Path[]) : [path as paper.Path]) {
      const steps = Math.min(40, Math.ceil(part.length / 24));
      // Not letters and other small things, nor the borders of the pages it was printed on.
      if (part.length < 48 || isPageFrame(part)) continue;
      for (let i = 0; i < steps; i++) {
        const pt = part.getPointAt((part.length * (i + 0.5)) / steps);
        all += part.length / steps;
        if (!outlines.some((o) => o.bounds.expand(96).contains(pt) && (o.contains(pt) || o.getNearestPoint(pt).getDistance(pt) < 48))) outside += part.length / steps;
      }
    }
  }
  // With less line than goes half way round it, it's a label that was split off on its own, not a piece.
  const { width, height } = piece.bounds;
  return all > width + height ? outside / all : 0;
}

/** Fits the pieces on the active fabric, and says what's wrong with where they went, each as `what: which piece`. */
export function fitAndCheck(): { problems: string[]; placed: number; usedLength: number; took: number } {
  const fabric = activeFabric();
  const typedLength = fabric.autoLength ? 0 : fabric.length;
  const started = Date.now();
  const result = autofitPieces();
  const took = Date.now() - started;
  const area = getFabricArea(fabric);
  if (!area) return { problems: [], placed: 0, usedLength: 0, took };
  const problems: string[] = [];
  const corner = fabricOrigin(fabric);
  const copies = layoutCopies().filter((c) => c.data.layoutFabric === fabric.id);
  const at = copies.map((copy) => {
    const rings = ringsOf(copy, corner);
    return { copy, rings, name: copy.name ?? "", rows: rowsOf(rings), edges: area.gap > SLACK ? edgePoints(rings, area.gap) : null };
  });

  for (const piece of getLayoutPieces().filter((l) => l.visible && l.children.length > 0)) {
    const needs = layoutNeeds(getCutRow(piece, fabric.id), area.folded);
    const mine = copies.filter((c) => c.data.layoutCopyOf === piece.name);
    if (mine.length !== needs.copies.length) problems.push(`the wrong number of copies: ${piece.name}`);
    // On folded fabric either way up cuts one of each, and one on the fold is the same both ways.
    if (area.folded || needs.half) continue;
    const over = mine.map((c) => isTurnedOver(piece, c));
    if (!over.includes(null) && over.filter(Boolean).length !== needs.copies.filter(Boolean).length) problems.push(`the wrong number turned over: ${piece.name}`);
  }

  const unplaced = new Set(result.unplacedNames);
  for (const { copy, rings, name } of at) {
    const piece = pieceOfCopy(copy)!;
    const isOff = unplaced.has(name) || unplaced.has(piece.name);
    const box = rings.length > 0 ? boxOf(rings) : null;
    if (!box) continue;
    const width = box.right - box.left;
    const isOnFold = area.folded && !!getCutRow(piece, fabric.id)?.onFold;
    if (isOff) {
      if (width <= area.width && !(isOnFold && result.notOnFoldNames?.length)) problems.push(`left off, but it fits: ${name}`);
      continue;
    }
    if (box.left < -SLACK || box.right > area.width + SLACK || box.top < -SLACK) problems.push(`off the fabric: ${name}`);
    const grain = grainOf(copy);
    // One on the fold goes by its fold, on folded fabric.
    if (grain && !isOnFold) {
      const off = Math.abs(((((grain.angle - 90) % 180) + 270) % 180) - 90);
      if (off > GRAIN_SLACK) problems.push(`off grain: ${name}`);
      else if (fabric.nap && Math.sin((grain.angle * Math.PI) / 180) * (grain.oneWay ? 1 : wayDown(grainOf(piece)!.angle)) < 0) problems.push(`against the nap: ${name}`);
    }
    if (isOnFold && !result.notOnFoldNames?.some((n) => n === name || n === piece.name)) {
      const fold = getFoldEdge(copy);
      if (!fold || Math.abs(fold.a.x - corner.x) > SLACK || Math.abs(fold.b.x - corner.x) > SLACK) problems.push(`not on the fold: ${name}`);
    }
  }
  at.forEach((a, i) => {
    if (a.rings.length === 0) return;
    for (const b of at.slice(i + 1)) {
      if (b.rings.length === 0) continue;
      if (overlapOf(a.rows, b.rows) > 0.1) problems.push(`on top of each other: ${a.name} and ${b.name}`);
      else if (a.edges && b.edges && areNearer(a.edges, b.edges, area.gap - SLACK)) problems.push(`too close together: ${a.name} and ${b.name}`);
    }
  });

  // What's said about it is what's there.
  const said = getLayoutSummary(fabric);
  if (result.placedCount > 0 && (!said || Math.abs(said.neededPx - result.usedLengthPx) > 1)) problems.push("the length used isn't what was said");
  if (typedLength > 0 && fabric.length !== typedLength) problems.push("changed the fabric's length");
  if (!(typedLength > 0) && result.placedCount > 0 && fabric.length * area.ppi < result.usedLengthPx - 1) problems.push("the length set is too short");

  // Made again from what's kept, as after any change: everything's where it was.
  const before = new Map(copies.map((c) => [c.name, boundsOfCopies([c])]));
  syncLayoutCopies();
  for (const copy of layoutCopies().filter((c) => c.data.layoutFabric === fabric.id)) {
    const was = before.get(copy.name);
    const is = boundsOfCopies([copy]);
    if (was && is && (was.topLeft.getDistance(is.topLeft) > 1 || was.bottomRight.getDistance(is.bottomRight) > 1)) problems.push(`moved when the copies were made again: ${copy.name}`);
  }
  return { problems, placed: result.placedCount, usedLength: result.usedLengthPx / area.ppi, took };
}

/** Draws the layout as an SVG, to look at one that's wrong. */
export function drawLayout(file: string) {
  const area = getFabricArea()!;
  const corner = fabricOrigin();
  const colours = ["#1f77b4", "#d62728", "#2ca02c", "#9467bd", "#ff7f0e", "#8c564b", "#17becf"];
  const copies = layoutCopies().filter((c) => c.data.layoutFabric === activeFabric().id);
  const box = (boundsOfCopies(copies) ?? new paperScope!.Rectangle(corner, new paperScope!.Size(1, 1))).unite(new paperScope!.Rectangle(corner, new paperScope!.Size(area.width, area.length)));
  const drawn = copies.map((copy, i) => {
    const colour = colours[i % colours.length];
    const lines = getPieceShapes(copy).filter(({ item }) => isShownIn(item, copy)).map(({ path }) => path.pathData).join("");
    const shape = ringsOf(copy, new paperScope!.Point(0, 0)).map((r) => `M${r.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("L")}Z`).join("");
    const middle = boundsOfCopies([copy])!.center;
    return `<path d="${shape}" fill="${colour}" fill-opacity="0.25"/><path d="${lines}" fill="none" stroke="${colour}" stroke-width="3"/><text x="${middle.x}" y="${middle.y}" font-size="60" text-anchor="middle">${copy.name.replace(/[<&]/g, "")}</text>`;
  });
  fs.writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x - 50} ${box.y - 50} ${box.width + 100} ${box.height + 100}"><rect x="${box.x - 50}" y="${box.y - 50}" width="${box.width + 100}" height="${box.height + 100}" fill="#fff"/><rect x="${corner.x}" y="${corner.y}" width="${area.width}" height="${area.length}" fill="#eee" stroke="#000" stroke-width="4"/>${drawn.join("")}</svg>`);
}
