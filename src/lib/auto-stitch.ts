import { compressRangeArray } from "@/lib/pagination";

export type Side = "left" | "right" | "top" | "bottom";

/** Where a line runs off a page: at the page's edge, or at the box the page clips its drawing to. */
export interface EdgeCut {
  side: Side;
  /** Along the side, in points: down from the top for left and right, across from the left for top and bottom. */
  pos: number;
  /** How far inside the page's edge the line stops, in points. */
  inset: number;
  /** The line's direction, 0 to π. */
  angle: number;
}

/** A short piece of text on a page, where it starts and how tall it is, in points. */
export interface PageLabel {
  text: string;
  x: number;
  y: number;
  size: number;
}

/** What auto stitch reads from a page. Sizes and places are in points from the page's top left. */
export interface PageOutline {
  width: number;
  height: number;
  cuts: EdgeCut[];
  /** Straight lines near the page's edges (borders, registration marks), as x0, y0, x1, y1… */
  marks: number[];
  /** How many characters of text the page has. */
  textLength: number;
  labels: PageLabel[];
}

/** How auto stitch thinks the pages go together: the import view's stitch settings. */
export interface StitchGuess {
  /** The pages in order, as the page range box takes them ("3-12,0,13-20"; 0 is a blank page). */
  pageRange: string;
  /** Pages per row when `lineDirection` is "column", pages per column when it's "row". */
  lineCount: number;
  lineDirection: "column" | "row";
  verticalAlignment: "top" | "bottom";
  /** How far each page overlaps the next one across and down, in points. */
  horizontalMargin: number;
  verticalMargin: number;
  /** How far a row (or a column, when pages run down) overlaps the one before it, by its number from 0, where that isn't the usual overlap. */
  lineOverlaps?: Record<number, number>;
  /** 0 to 1: the share of lines at page edges that carry on where the next page starts. */
  confidence: number;
  /** Set on a best guess that isn't sure enough to go by unless someone checks it. */
  doubtful?: true;
}

/** A cut as the matching uses it: how its line moves along the side for each point it goes into the page. */
interface Cut {
  pos: number;
  inset: number;
  angle: number;
  slope: number;
}
type Edges = Record<Side, Cut[]>;

/** Two lines within this angle of each other can be one line (radians). */
const ANGLE_TOLERANCE = 0.1;
/** How far off a line can land on the next page and still be the same line, in points. */
const POS_TOLERANCE = 1.5;
/** Lines that stop at the same spot on two pages' shared edge join up, whatever their angles. */
const TOUCHING = 0.75;
/** An overlap this close to the pages simply meeting is taken as that. */
const SNAP = 1.5;
/** Where pages repeat a strip of the pattern, curves bend across it: what a line may be off by, per point of strip. */
const POS_DRIFT = 0.06;
const ANGLE_DRIFT = 1 / 150;
/** How far a whole page may sit off its neighbour, along their shared edge. */
const JITTER = 3;
/** A line this close to square with the side says nothing about the overlap. */
const FLAT_SLOPE = 0.06;
/** Pages never overlap by more than this share of their size. */
const MAX_OVERLAP = 0.3;
/** A cut at the same place on this share of the pages is page furniture (a border, a mark), not pattern. */
const FURNITURE_SHARE = 0.5;
/** What a line that leads nowhere costs, against 1 for a line that carries on. */
const LOOSE_END_COST = 0.5;
/** What each blank page added costs. */
const BLANK_COST = 1;
/** What leaving out a page at the start costs. */
const SKIPPED_PAGE_COST = 0.5;
/** The most pages left out at the start (covers), besides a run of instructions. */
const MAX_SKIPPED = 4;
/** A blank goes in only when it joins up this many more lines. */
const BLANK_GAIN = 2;
/** A line running off this many pages at the same place is a border or a mark, when the page is likely instructions. */
const SHARED_MARK = 3;
/** A mark at least this share of the page long is a line to trim or overlap at. */
const LONG_MARK = 0.8;
/** The overlap the marks give has to join up at least this share of the lines the lines' own does. */
const MARKED_FIT = 0.95;
/** How many other overlaps are tried, and the least they need of the votes the first has. */
const MAX_OTHERS = 4;
const OTHER_SHARE = 0.3;
/** Another overlap has to join up this many times the lines to be used instead. */
const OTHER_GAIN = 1.15;

const angleGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % Math.PI;
  return Math.min(d, Math.PI - d);
};

function edgesOf(page: PageOutline, furniture: Set<string>): Edges {
  const edges: Edges = { left: [], right: [], top: [], bottom: [] };
  for (const c of page.cuts) {
    if (furniture.has(cutKey(c))) continue;
    const upright = c.side === "left" || c.side === "right";
    const slope = upright ? Math.tan(c.angle) : 1 / Math.tan(c.angle);
    edges[c.side].push({ pos: c.pos, inset: c.inset, angle: c.angle, slope });
  }
  return edges;
}

const cutKey = (c: EdgeCut) => `${c.side}|${Math.round(c.pos)}|${Math.round(c.inset)}|${Math.round(c.angle * 20)}`;

/** Cuts that sit at the same place on many of the pages: borders, registration marks, grids. */
function findFurniture(pages: PageOutline[]): Set<string> {
  const counts = new Map<string, number>();
  for (const p of pages) {
    for (const key of new Set(p.cuts.map(cutKey))) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const need = Math.max(3, Math.ceil(pages.length * FURNITURE_SHARE));
  const out = new Set<string>();
  for (const [key, n] of counts) if (n >= need) out.add(key);
  return out;
}

const cutCount = (e: Edges) => e.left.length + e.right.length + e.top.length + e.bottom.length;

interface Vote {
  overlap: number;
  weight: number;
  /** The overlap if the two lines simply met where they stop. */
  base: number;
}

/**
 * For each line leaving `far` (a page's right or bottom) and each line entering `near` (the next
 * page's left or top) that could be the same line, the overlap that would join them up.
 * `flat` counts lines square to the side that meet: they fit any overlap.
 */
function overlapVotes(far: Cut[], near: Cut[], maxOverlap: number, votes: Vote[]): number {
  let flat = 0;
  for (const p of far) {
    for (const q of near) {
      if (angleGap(p.angle, q.angle) > ANGLE_TOLERANCE) continue;
      const slope = (p.slope + q.slope) / 2;
      const base = p.inset + q.inset;
      if (Math.abs(slope) < FLAT_SLOPE) {
        if (Math.abs(q.pos - p.pos) <= POS_TOLERANCE) flat++;
        continue;
      }
      // Sloping lines that stop at the same spot on both pages: the pages meet there.
      if (Math.abs(q.pos - p.pos) <= TOUCHING) {
        votes.push({ overlap: base, weight: 1, base });
        continue;
      }
      const overlap = base - (q.pos - p.pos) / slope;
      if (overlap < base - 1 || overlap > maxOverlap) continue;
      votes.push({ overlap: Math.max(0, overlap), weight: Math.min(1, Math.abs(slope) * 2), base });
    }
  }
  return flat;
}

interface Tally {
  overlap: number;
  support: number;
  /** The overlap if the pages simply met where their lines stop. */
  base: number;
  /** Other overlaps a good share of the lines fit. */
  others: number[];
  /** Whether every line is square to the side, so they say nothing about the overlap. */
  unsure: boolean;
}

/** The overlap most votes agree on, and how many lines back it. */
function tally(votes: Vote[], flat: number, flatOverlaps: number[]): Tally {
  if (votes.length === 0) {
    const sorted = [...flatOverlaps].sort((a, b) => a - b);
    const base = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    return { overlap: base, support: flat, base, others: [], unsure: true };
  }
  const best = mostAgreed(votes);
  const others: number[] = [];
  let left = votes;
  let last = best;
  while (others.length < MAX_OTHERS) {
    left = left.filter((v) => v.overlap < last.from || v.overlap > last.to);
    if (left.length === 0) break;
    last = mostAgreed(left);
    if (last.sum < best.sum * OTHER_SHARE) break;
    others.push(last.overlap);
  }
  return { overlap: best.overlap, support: best.sum + flat, base: best.base, others, unsure: false };
}

/** The overlap most of these votes agree on (within 2 points), how much weight they have, and the range they're in. */
function mostAgreed(votes: Vote[]): { overlap: number; base: number; sum: number; from: number; to: number } {
  votes.sort((a, b) => a.overlap - b.overlap);
  let bestSum = 0, sum = 0, lo = 0, bestLo = 0, bestHi = 0;
  for (let hi = 0; hi < votes.length; hi++) {
    sum += votes[hi].weight;
    while (votes[hi].overlap - votes[lo].overlap > 2) sum -= votes[lo++].weight;
    if (sum > bestSum + 1e-9) { bestSum = sum; bestLo = lo; bestHi = hi; }
  }
  // The middle vote, by weight.
  let half = bestSum / 2, mid = bestLo;
  while (mid < bestHi && half > votes[mid].weight) half -= votes[mid++].weight;
  let overlap = votes[mid].overlap;
  // Pages that simply meet where their lines stop are by far the most common: small differences are rounding.
  const bases = votes.slice(bestLo, bestHi + 1).map((v) => v.base).sort((a, b) => a - b);
  const base = bases[Math.floor(bases.length / 2)];
  if (Math.abs(overlap - base) <= SNAP) overlap = base;
  return { overlap, base, sum: bestSum, from: votes[bestLo].overlap, to: votes[bestHi].overlap };
}

/** How many lines carry on from `far` to `near` at this overlap, and how many don't. */
function link(far: Cut[], near: Cut[], overlap: number): { matched: number; loose: number } {
  // How far off each line of `far` lands from each line of `near` it could be, at this overlap.
  const offsets: number[] = [];
  const pairs: { i: number; j: number; offset: number; strict: boolean; slack: number }[] = [];
  far.forEach((p, i) => near.forEach((q, j) => {
    // The strip of pattern both pages show.
    const strip = Math.max(0, overlap - p.inset - q.inset);
    const sameAngle = angleGap(p.angle, q.angle) <= ANGLE_TOLERANCE + strip * ANGLE_DRIFT;
    if (!sameAngle && strip >= 1) return;
    const offset = q.pos - p.pos + (sameAngle ? strip * (p.slope + q.slope) / 2 : 0);
    if (Math.abs(offset) > JITTER + POS_TOLERANCE + strip * POS_DRIFT) return;
    // Lines at different angles only join up where they touch.
    pairs.push({ i, j, offset, strict: !sameAngle, slack: strip * POS_DRIFT });
    offsets.push(offset);
  }));
  // Some files set each page a point or two off: the shift most lines agree on.
  offsets.sort((a, b) => a - b);
  let shift = 0, most = 0;
  for (let lo = 0, hi = 0; hi < offsets.length; hi++) {
    while (offsets[hi] - offsets[lo] > POS_TOLERANCE) lo++;
    const mid = (offsets[lo] + offsets[hi]) / 2;
    const count = hi - lo + 1;
    if (Math.abs(mid) <= JITTER && (count > most || (count === most && Math.abs(mid) < Math.abs(shift)))) { most = count; shift = mid; }
  }
  pairs.sort((a, b) => Math.abs(a.offset - shift) - Math.abs(b.offset - shift));
  const usedFar = new Uint8Array(far.length), usedNear = new Uint8Array(near.length);
  let matched = 0;
  for (const pair of pairs) {
    if (usedFar[pair.i] || usedNear[pair.j]) continue;
    if (Math.abs(pair.offset - shift) > (pair.strict ? TOUCHING : POS_TOLERANCE + pair.slack)) continue;
    usedFar[pair.i] = usedNear[pair.j] = 1;
    matched++;
  }
  return { matched, loose: far.length + near.length - 2 * matched };
}

interface Layout {
  /** The cell each page sits in, counting along lines. */
  cells: number[];
  lineCount: number;
  lineDirection: "column" | "row";
  verticalAlignment: "top" | "bottom";
  matched: number;
  loose: number;
  score: number;
}

class Matcher {
  private cache = new Map<number, { matched: number; loose: number }>();
  constructor(private tiles: Edges[], private overlapX: number, private overlapY: number) {}

  overlap(axis: "x" | "y") {
    return axis === "x" ? this.overlapX : this.overlapY;
  }

  /** Lines carrying on from page `a` to page `b`, where b is right of a ("x") or below it ("y"). */
  between(a: number, b: number, axis: "x" | "y") {
    const key = (a * this.tiles.length + b) * 2 + (axis === "x" ? 0 : 1);
    let hit = this.cache.get(key);
    if (!hit) {
      hit = axis === "x"
        ? link(this.tiles[a].right, this.tiles[b].left, this.overlapX)
        : link(this.tiles[a].bottom, this.tiles[b].top, this.overlapY);
      this.cache.set(key, hit);
    }
    return hit;
  }
}

/**
 * Lays the pages out `lineCount` to a line, adding a blank where a page joins up better one
 * place on, and scores how well the lines carry on from page to page.
 */
function layOut(
  tiles: Edges[], order: number[], matcher: Matcher, lineCount: number,
  lineDirection: "column" | "row", verticalAlignment: "top" | "bottom",
): Layout {
  const across = lineDirection === "column";
  const flipped = verticalAlignment === "bottom";
  const at = new Map<number, number>();
  const cells: number[] = [];

  // How the page in `cell` fits the page before it in its line and the page beside it in the line before.
  const fit = (page: number, cell: number) => {
    let score = 0, matched = 0, loose = 0;
    const join = (other: number | undefined, axis: "x" | "y", otherFirst: boolean, side: Side) => {
      if (other === undefined) {
        const n = tiles[page][side].length;
        loose += n;
        score -= n * LOOSE_END_COST;
        return;
      }
      const l = otherFirst ? matcher.between(other, page, axis) : matcher.between(page, other, axis);
      matched += l.matched;
      loose += l.loose;
      score += l.matched - l.loose * LOOSE_END_COST;
    };
    const inLine = cell % lineCount > 0 ? at.get(cell - 1) : undefined;
    const lineBefore = at.get(cell - lineCount);
    if (across) {
      join(inLine, "x", true, "left");
      join(lineBefore, "y", !flipped, flipped ? "bottom" : "top");
    } else {
      join(inLine, "y", !flipped, flipped ? "bottom" : "top");
      join(lineBefore, "x", true, "left");
    }
    return { score, matched, loose };
  };

  // The best place from `next` on, leaving a blank only where that joins up enough more lines to be worth it.
  const bestFrom = <T extends { score: number; matched: number }>(next: number, fitIn: (cell: number) => T) => {
    let best = fitIn(next), gap = 0;
    for (let g = 1; g < lineCount; g++) {
      const f = fitIn(next + g);
      if (f.score >= best.score + BLANK_GAIN + (g - gap) * BLANK_COST && f.matched > best.matched) { best = f; gap = g; }
    }
    return { best, gap };
  };

  // The fit of a page in a cell, counting how the page after it then fits, which may need a blank before it too:
  // a page with nothing above or before it to go by is placed by the page that follows.
  const fitWithNext = (i: number, cell: number) => {
    const here = fit(order[i], cell);
    if (i + 1 >= order.length) return { here, score: here.score, matched: here.matched };
    at.set(cell, order[i]);
    const { best: after, gap } = bestFrom(cell + 1, (c) => fit(order[i + 1], c));
    at.delete(cell);
    return { here, score: here.score + after.score - gap * BLANK_COST, matched: here.matched + after.matched };
  };

  let next = 0, score = 0, matched = 0, loose = 0, blanks = 0;
  for (let i = 0; i < order.length; i++) {
    const page = order[i];
    const { best, gap } = next > 0 ? bestFrom(next, (c) => fitWithNext(i, c)) : { best: fitWithNext(i, next), gap: 0 };
    const cell = next + gap;
    at.set(cell, page);
    cells.push(cell);
    next = cell + 1;
    blanks += gap;
    score += best.here.score;
    matched += best.here.matched;
    loose += best.here.loose;
  }

  // Lines running off the far side of the grid, or into a blank.
  order.forEach((page, i) => {
    const cell = cells[i];
    const lineEnd = cell % lineCount === lineCount - 1 || !at.has(cell + 1);
    const lastLine = !at.has(cell + lineCount);
    const endSide: Side = across ? "right" : flipped ? "top" : "bottom";
    const lastSide: Side = across ? (flipped ? "top" : "bottom") : "right";
    const n = (lineEnd ? tiles[page][endSide].length : 0) + (lastLine ? tiles[page][lastSide].length : 0);
    loose += n;
    score -= n * LOOSE_END_COST;
  });
  return { cells, lineCount, lineDirection, verticalAlignment, matched, loose, score: score - blanks * BLANK_COST };
}

/** The votes of one page's `far` side against another's `near` side, gathered by `tallyPairs`. */
function tallyPairs(pairs: Iterable<[Cut[], Cut[]]>, maxOverlap: number): Tally {
  const votes: Vote[] = [];
  const flatOverlaps: number[] = [];
  let flat = 0;
  for (const [a, b] of pairs) {
    const n = overlapVotes(a, b, maxOverlap, votes);
    if (n > 0) flatOverlaps.push(a[0].inset + b[0].inset);
    flat += n;
  }
  return tally(votes, flat, flatOverlaps);
}

/** The overlap, and the lines backing it, for pages `step` apart: `far` of one against `near` of the other. */
function stepTally(tiles: Edges[], step: number, far: Side, near: Side, flip: boolean, maxOverlap: number): Tally {
  const pairs: [Cut[], Cut[]][] = [];
  for (let i = 0; i + step < tiles.length; i++) pairs.push([tiles[flip ? i + step : i][far], tiles[flip ? i : i + step][near]]);
  return tallyPairs(pairs, maxOverlap);
}

/** Layouts worth trying: the line counts whose pages a line apart share the most lines. */
const MAX_CANDIDATES = 8;
/** Fewer lines than this carrying on between pages isn't enough to go on. */
const MIN_MATCHED = 3;
/** A page with this much more text than most of the pattern's is instructions, when no lines run from it to another page. */
const TEXT_PAGE_FACTOR = 5;
const TEXT_PAGE_MIN = 300;
/** Pages whose sizes are within this share of each other are the same size: some files trim each page a little differently. */
const SAME_SIZE = 0.01;
/** Below this, the pages may not be in reading order: try fitting them together in any order. */
const SURE = 0.6;
/** Any-order fitting must beat the in-order layout by this much to be used. */
const ANY_ORDER_LEAD = 0.15;
/** Below this, a place printed on every page is trusted more than the lines. */
const SURE_WITH_LABELS = 0.7;
/** A guess with less than this share of lines joined up is doubtful. */
const MIN_CONFIDENCE = 0.45;
/**
 * Dashed lines on pages that repeat a strip often have a gap where the page ends, so many of them lead nowhere. With this
 * share of the lines joined up, a guess is still sure when neighbours share at least LIFT times what any two pages do.
 */
const MIN_DASHED_CONFIDENCE = 0.35;
const LIFT = 3;
const MIN_LIFT_MATCHED = 50;
/**
 * A doubtful guess is only given when this share of the lines where its pages meet carry on: at a right join most of
 * them do, and where most don't, anyone can see that it's wrong.
 */
const MIN_JOINED = 0.5;
/** A gap this wide between pages, a quarter of an inch, is worth checking. Narrower ones are pages trimmed a little differently. */
const WIDE_GAP = 18;
/** What could happen by luck more often than this (the usual 1 time in 20) says nothing. */
const LUCK = 0.05;
/** Page labels must be on this share of the pages to be trusted. */
const LABEL_SHARE = 0.8;
/** How far a page's label may be from where it is on the pattern's first page, in points. */
const LABEL_SHIFT = 20;
/** A layout read from labels must fill this share of its places. */
const LEAST_FILLED = 0.5;

/** A layout found one way or another, before it becomes a StitchGuess. */
interface Found {
  /** Page numbers (1-based, in the whole document) in grid order, "0" for a blank. */
  flat: string[];
  lineCount: number;
  lineDirection: "column" | "row";
  verticalAlignment: "top" | "bottom";
  /** Null when this way of looking says nothing about the overlap. */
  overlapX: number | null;
  overlapY: number | null;
  confidence: number;
  /** Whether pages side by side share far more lines than pages that aren't, which is no accident. */
  standsOut?: boolean;
  /** Whether the lines where pages meet say too little for this to be worth checking. Only worked out when it isn't sure. */
  joinsBadly?: boolean;
}

/** Which pages have so much text that they're likely instructions. */
function textPages(outlines: PageOutline[], tiles: Edges[]): boolean[] {
  // Compared with the pages lines run off: with many pages of instructions, those would be the usual ones.
  const lined = outlines.filter((_, i) => cutCount(tiles[i]) > 0);
  const texts = (lined.length ? lined : outlines).map((p) => p.textLength).sort((a, b) => a - b);
  const limit = Math.max(TEXT_PAGE_MIN, texts[Math.floor(texts.length / 2)] * TEXT_PAGE_FACTOR);
  return outlines.map((p) => p.textLength > limit);
}

/** How many pages come before the pattern: a run no lines run off, up to its last page of instructions. */
function instructionsFirst(tiles: Edges[], isText: boolean[]): number {
  let count = 0;
  for (let i = 0; i < tiles.length && cutCount(tiles[i]) === 0; i++) if (isText[i]) count = i + 1;
  return count;
}

/** The pages in the order they come, some number to a line. */
function inOrder(tiles: Edges[], outlines: PageOutline[], isText: boolean[], group: number[], maxX: number, maxY: number, marked: Record<"x" | "y", number | null>): Found | null {
  const n = tiles.length;
  // Do the pages run across (each next page to the right) or down?
  const nextX = stepTally(tiles, 1, "right", "left", false, maxX);
  const nextY = stepTally(tiles, 1, "bottom", "top", false, maxY);
  const nextYFlipped = stepTally(tiles, 1, "bottom", "top", true, maxY);
  const across = nextX.support >= Math.max(nextY.support, nextYFlipped.support);

  interface Candidate { lineCount: number; flipped: boolean; x: Tally | null; y: Tally | null; support: number }
  const candidates: Candidate[] = [];
  if (across) {
    for (let c = 1; c < n; c++) {
      for (const flipped of [false, true]) {
        const y = stepTally(tiles, c, "bottom", "top", flipped, maxY);
        if (y.support > 0) candidates.push({ lineCount: c, flipped, x: nextX, y, support: y.support });
      }
    }
    candidates.sort((a, b) => b.support - a.support);
    candidates.length = Math.min(candidates.length, MAX_CANDIDATES);
    candidates.push({ lineCount: n, flipped: false, x: nextX, y: null, support: 0 });
  } else {
    const flipped = nextYFlipped.support > nextY.support;
    const y = flipped ? nextYFlipped : nextY;
    for (let c = 1; c < n; c++) {
      const x = stepTally(tiles, c, "right", "left", false, maxX);
      if (x.support > 0) candidates.push({ lineCount: c, flipped, x, y, support: x.support });
    }
    candidates.sort((a, b) => b.support - a.support);
    candidates.length = Math.min(candidates.length, MAX_CANDIDATES);
    candidates.push({ lineCount: n, flipped, x: null, y, support: 0 });
  }

  const lead = instructionsFirst(tiles, isText);
  let best: { layout: Layout; skipped: number; candidate: Candidate; score: number } | null = null;
  for (const candidate of candidates) {
    const matcher = new Matcher(tiles, candidate.x?.overlap ?? 0, candidate.y?.overlap ?? 0);
    for (let skipped = 0; skipped <= Math.min(lead + MAX_SKIPPED, n - 2); skipped++) {
      if (skipped > MAX_SKIPPED && skipped < lead) continue;
      const order = tiles.map((_, i) => i).slice(skipped);
      const layout = layOut(tiles, order, matcher, Math.min(candidate.lineCount, order.length), across ? "column" : "row", candidate.flipped ? "bottom" : "top");
      // A page left out still has its lines: they lead nowhere.
      let score = layout.score - skipped * SKIPPED_PAGE_COST;
      for (let i = 0; i < skipped; i++) score -= cutCount(tiles[i]) * LOOSE_END_COST;
      if (!best || score > best.score + 1e-9) best = { layout, skipped, candidate, score };
    }
  }
  if (!best || best.layout.matched < MIN_MATCHED) return null;

  const { skipped } = best;
  let { layout, candidate } = best;
  const order = tiles.map((_, i) => i).slice(skipped);
  const withOverlaps = (x: Tally | null, y: Tally | null) =>
    layOut(tiles, order, new Matcher(tiles, x?.overlap ?? 0, y?.overlap ?? 0), layout.lineCount, layout.lineDirection, layout.verticalAlignment);
  // Sizes drawn evenly apart can run into each other's lines at the wrong overlap, which looks like
  // a join. The right one joins up more of the lines all over.
  for (const axis of ["x", "y"] as const) {
    const first = candidate[axis];
    for (const overlap of first?.others ?? []) {
      const tried = { ...candidate, [axis]: { ...first!, overlap } };
      const other = withOverlaps(tried.x, tried.y);
      // Pages that simply meet are the most common, so that needs less to go on.
      const gain = Math.abs(overlap - first!.base) <= SNAP ? 1 : OTHER_GAIN;
      if (other.score > layout.score && other.matched >= layout.matched * gain) {
        layout = other;
        candidate = tried;
      }
    }
  }
  // Registration marks that give the same overlap both ways are right when the lines fit it as well.
  if (candidate.x && candidate.y && marked.x !== null && marked.y !== null && Math.abs(marked.x - marked.y) <= SNAP) {
    const { x, y } = candidate;
    if (Math.abs(x.overlap - marked.x) > SNAP || Math.abs(y.overlap - marked.y) > SNAP) {
      const tried = { ...candidate, x: { ...x, overlap: marked.x, unsure: false }, y: { ...y, overlap: marked.y, unsure: false } };
      const other = withOverlaps(tried.x, tried.y);
      if (other.matched >= layout.matched * MARKED_FIT) {
        layout = other;
        candidate = tried;
      }
    }
  }
  // Where the lines one way say nothing about the overlap, pages repeat as wide a strip as the other way.
  const { x, y } = candidate;
  if (x && y && x.unsure !== y.unsure) {
    const [sure, unsure] = x.unsure ? [y, x] : [x, y];
    const strip = sure.overlap - sure.base;
    if (strip > SNAP) {
      const filled = { ...unsure, overlap: unsure.base + strip };
      const tried = x.unsure ? { ...candidate, x: filled } : { ...candidate, y: filled };
      const other = withOverlaps(tried.x, tried.y);
      if (other.matched >= layout.matched) {
        layout = other;
        candidate = tried;
      }
    }
  }
  // Instructions before and after the pattern that ended up in the grid.
  const { cells } = layout;
  const matcher = new Matcher(tiles, candidate.x?.overlap ?? 0, candidate.y?.overlap ?? 0);
  const { from, to } = patternPages(order, layout, matcher, isText, ownLines(outlines).map((lines) => lines.length === 0));

  const flat: string[] = [];
  const firstCell = from === 0 ? 0 : cells[cells.length - 1] < layout.lineCount ? cells[from] : cells[from] - (cells[from] % layout.lineCount);
  for (let i = from; i < to; i++) {
    while (flat.length < cells[i] - firstCell) flat.push("0");
    flat.push(String(group[order[i]] + 1));
  }
  let loose = layout.loose;
  for (let i = 0; i < skipped; i++) if (!isText[i]) loose += cutCount(tiles[i]);
  for (let i = 0; i < order.length; i++) if (i < from || i >= to) loose -= cutCount(tiles[order[i]]);
  const found: Found = {
    flat,
    lineCount: Math.min(layout.lineCount, flat.length),
    lineDirection: layout.lineDirection,
    verticalAlignment: layout.verticalAlignment,
    overlapX: candidate.x && candidate.x.support > 0 ? candidate.x.overlap : null,
    overlapY: candidate.y && candidate.y.support > 0 ? candidate.y.overlap : null,
    confidence: layout.matched / Math.max(1, layout.matched + loose),
  };
  if (found.confidence < MIN_CONFIDENCE) {
    const shared = sharedLines(order, neighboursIn(order, layout), tiles, matcher);
    found.standsOut = found.confidence >= MIN_DASHED_CONFIDENCE && standsOut(shared);
    found.joinsBadly = joinsBadly(shared);
  }
  // One line of pages running down is one page to a row.
  if (found.lineDirection === "row" && found.lineCount >= flat.length) {
    found.lineDirection = "column";
    found.lineCount = 1;
  }
  return withoutBlankSides(found);
}

interface Shared { matched: number; lines: number }

/** The page to the right of each page (x), and the one below it (y). */
type Neighbours = Record<"x" | "y", Map<number, number>>;

/** Which pages a layout puts side by side. */
function neighboursIn(order: number[], layout: Pick<Layout, "cells" | "lineCount" | "lineDirection" | "verticalAlignment">): Neighbours {
  const { cells, lineCount } = layout;
  const across = layout.lineDirection === "column", flipped = layout.verticalAlignment === "bottom";
  const at = new Map(cells.map((cell, i) => [cell, order[i]]));
  const beside = { x: new Map<number, number>(), y: new Map<number, number>() };
  cells.forEach((cell, i) => {
    const along = cell % lineCount < lineCount - 1 ? at.get(cell + 1) : undefined, next = at.get(cell + lineCount);
    const [right, down] = across ? [along, next] : [next, along];
    if (right !== undefined) beside.x.set(order[i], right);
    if (down !== undefined) beside.y.set(flipped ? down : order[i], flipped ? order[i] : down);
  });
  return beside;
}

/** How many lines carry on between the pages put side by side (near), and between those that aren't (far). */
function sharedLines(order: number[], beside: Neighbours, tiles: Edges[], matcher: Matcher): { near: Shared; far: Shared } {
  const near = { matched: 0, lines: 0 }, far = { matched: 0, lines: 0 };
  for (const axis of ["x", "y"] as const) {
    for (const a of order) for (const b of order) {
      const lines = axis === "x" ? Math.min(tiles[a].right.length, tiles[b].left.length) : Math.min(tiles[a].bottom.length, tiles[b].top.length);
      if (a === b || lines === 0) continue;
      const sum = beside[axis].get(a) === b ? near : far;
      sum.matched += matcher.between(a, b, axis).matched;
      sum.lines += lines;
    }
  }
  return { near, far };
}

/** Whether the pages side by side share many more of their lines than any two pages do. */
const standsOut = ({ near, far }: { near: Shared; far: Shared }): boolean =>
  near.matched >= MIN_LIFT_MATCHED && near.matched * far.lines >= LIFT * far.matched * near.lines;

/**
 * Whether the pages side by side share no more of their lines than luck would give them, going by what any two pages
 * share. On grid paper every layout fits, so the lines don't say which is right. It's how likely it is that this many
 * of the lines that carry on would be the ones between neighbours, if they were shared out at random (Fisher's exact
 * test). Never with no other pages to compare.
 */
function fitsByLuck({ near, far }: { near: Shared; far: Shared }): boolean {
  if (far.lines === 0) return false;
  const matched = near.matched + far.matched, lines = near.lines + far.lines;
  // Logarithms, as the numbers of ways are far too big.
  const logs = [0];
  for (let i = 1; i <= lines; i++) logs.push(logs[i - 1] + Math.log(i));
  const ways = (n: number, k: number) => logs[n] - logs[k] - logs[n - k];
  let chance = 0;
  for (let k = near.matched; k <= Math.min(near.lines, matched); k++) {
    if (matched - k <= far.lines) chance += Math.exp(ways(near.lines, k) + ways(far.lines, matched - k) - ways(lines, matched));
  }
  return chance > LUCK;
}

/** Whether too few of the lines where pages meet carry on, or no more than luck would give, for a guess to be worth checking. */
const joinsBadly = (shared: { near: Shared; far: Shared }): boolean =>
  shared.near.matched < shared.near.lines * MIN_JOINED || fitsByLuck(shared);

/**
 * Whether a layout puts pages in the wrong places, or leaves them out: the lines on one side of a page carry on nowhere
 * in it, but they do on another page whose lines carry on nowhere either. A layout can still join up most of its lines
 * then, as when a file has a few small patterns and they're put in one grid. `own` is `tiles` without borders and marks,
 * which fit on any page.
 */
function missesJoins(found: Found, tiles: Edges[], own: Edges[], group: number[]): boolean {
  const { beside, matcher } = placed(found, tiles, group);
  // The overlap can be wrong too, so lines that simply meet count as well.
  const ownMatchers = [new Matcher(own, matcher.overlap("x"), matcher.overlap("y")), new Matcher(own, 0, 0)];
  return (["x", "y"] as const).some((axis) => {
    const [far, near]: Side[] = axis === "x" ? ["right", "left"] : ["bottom", "top"];
    const open = { far: new Set(tiles.keys()), near: new Set(tiles.keys()) };
    for (const [a, b] of beside[axis]) {
      if (matcher.between(a, b, axis).matched === 0) continue;
      open.far.delete(a);
      open.near.delete(b);
    }
    return [...open.far].some((a) => [...open.near].some((b) => {
      const matched = Math.max(...ownMatchers.map((m) => m.between(a, b, axis).matched));
      return a !== b && beside[axis].get(a) !== b && matched >= MIN_MATCHED && matched >= Math.max(own[a][far].length, own[b][near].length) * SURE;
    }));
  });
}

/**
 * The rows (or columns, when pages run down) that need an overlap of their own: some files have pages that stop drawing
 * further in than the rest, so the usual overlap leaves a gap, or takes away some of the pattern. `gaps` is whether some
 * pages still don't meet, as when pages in the same row need different overlaps.
 */
function ownOverlaps(found: Found, tiles: Edges[], own: Edges[], group: number[]): { lineOverlaps: Record<number, number>; gaps: boolean } {
  const { beside, matcher, lineOf } = placed(found, tiles, group);
  const meeting = new Matcher(own, 0, 0);
  const lineOverlaps: Record<number, number> = {};
  let gaps = false;
  for (const axis of ["x", "y"] as const) {
    if (found[axis === "x" ? "overlapX" : "overlapY"] === null) continue;
    const [far, near]: Side[] = axis === "x" ? ["right", "left"] : ["bottom", "top"];
    const usual = matcher.overlap(axis);
    const least = (cuts: Cut[]) => Math.min(...cuts.map((c) => c.inset));
    // For each line, the overlaps its pages need with the line before: where their lines stop, or the usual one.
    const needed = new Map<number, number[]>();
    for (const [a, b] of beside[axis]) {
      const { matched } = matcher.between(a, b, axis);
      const most = Math.max(own[a][far].length, own[b][near].length);
      const meets = most === 0 ? 0 : meeting.between(a, b, axis).matched;
      if (Math.max(matched, meets) < MIN_MATCHED) continue;
      const stops = least(tiles[a][far]) + least(tiles[b][near]);
      const leavesGap = matched >= MIN_MATCHED && stops - usual >= WIDE_GAP;
      const tooFar = usual - stops >= WIDE_GAP && meets >= MIN_MATCHED && meets >= most * SURE && matched < meets * SURE;
      const line = Math.max(lineOf(a), lineOf(b));
      needed.set(line, [...(needed.get(line) ?? []), leavesGap || tooFar ? stops : usual]);
    }
    const between = (axis === "y") === (found.lineDirection === "column");
    for (const [line, overlaps] of needed) {
      if (overlaps.every((o) => o === usual)) continue;
      const least = Math.min(...overlaps), most = Math.max(...overlaps);
      if (between && most - least <= JITTER) lineOverlaps[line] = Math.round((least + most) / 2);
      else gaps = true;
    }
  }
  return { lineOverlaps, gaps };
}

/** Which pages (by their place in `tiles`) a found layout puts side by side, and how their lines join up at its overlaps. */
function placed(found: Found, tiles: Edges[], group: number[]) {
  const cells = found.flat.flatMap((page, cell) => (page === "0" ? [] : [cell]));
  const order = cells.map((cell) => group.indexOf(Number(found.flat[cell]) - 1));
  return {
    beside: neighboursIn(order, { ...found, cells }),
    matcher: new Matcher(tiles, found.overlapX ?? 0, found.overlapY ?? 0),
    /** The row or column a page is in, counting along the way the pages run. */
    lineOf: (tile: number) => Math.floor(cells[order.indexOf(tile)] / found.lineCount),
  };
}

/** The lines running off each page, but for ones at the same place on several pages: borders and marks. */
function ownLines(outlines: PageOutline[]): EdgeCut[][] {
  const opposite: Record<Side, Side> = { left: "right", right: "left", top: "bottom", bottom: "top" };
  // A mark is often drawn at the opposite side too, the other way round.
  const alike = (a: EdgeCut, b: EdgeCut) => Math.abs(a.pos - b.pos) <= JITTER && Math.abs(a.inset - b.inset) <= JITTER
    && (a.side === b.side ? angleGap(a.angle, b.angle) : a.side === opposite[b.side] ? angleGap(a.angle, Math.PI - b.angle) : Infinity) <= ANGLE_TOLERANCE;
  return outlines.map((page) => page.cuts.filter((c) => outlines.filter((p) => p.cuts.some((d) => alike(c, d))).length < SHARED_MARK));
}

/**
 * The part of a layout that's pattern, from `from` up to `to`. Instructions at the start fill whole lines, or
 * they'd have been skipped, unless there's only one line. What's left out at either end is mostly pages of
 * text, with no lines carrying on to or from any of them. The one next to the pattern has no lines of its own
 * running off it: those could be pattern, and an extra page does less harm than a missing one.
 */
function patternPages(order: number[], layout: Layout, matcher: Matcher, isText: boolean[], bare: boolean[]): { from: number; to: number } {
  const { cells, lineCount } = layout;
  const across = layout.lineDirection === "column", flipped = layout.verticalAlignment === "bottom";
  const at = new Map(cells.map((cell, i) => [cell, i]));
  const joined = new Array<boolean>(order.length).fill(false);
  const check = (i: number, j: number | undefined, along: boolean) => {
    if (j === undefined) return;
    const [a, b] = along === across || !flipped ? [i, j] : [j, i];
    if (matcher.between(order[a], order[b], along === across ? "x" : "y").matched > 0) joined[i] = joined[j] = true;
  };
  cells.forEach((cell, i) => {
    if (cell % lineCount < lineCount - 1) check(i, at.get(cell + 1), true);
    check(i, at.get(cell + lineCount), false);
  });
  let to = order.length;
  for (let i = order.length - 1, texts = 0; i >= 2 && !joined[i]; i--) {
    if (!isText[order[i]]) continue;
    texts++;
    if (texts * 2 > order.length - i && bare[order[i]]) to = i;
  }
  const oneLine = cells[cells.length - 1] < lineCount;
  let from = 0;
  for (let i = 0, texts = 0; i < to - 2 && !joined[i]; i++) {
    if (isText[order[i]]) texts++;
    const lineEnds = oneLine || Math.floor(cells[i + 1] / lineCount) > Math.floor(cells[i] / lineCount);
    if (texts * 2 > i + 1 && isText[order[i]] && bare[order[i]] && lineEnds) from = i + 1;
  }
  return { from, to };
}

/** The layout without the columns that are blank all the way down at either side. */
function withoutBlankSides(found: Found): Found {
  if (found.lineDirection !== "column") return found;
  const { flat, lineCount } = found;
  const cols = flat.flatMap((page, i) => (page === "0" ? [] : [i % lineCount]));
  const first = Math.min(...cols), last = Math.max(...cols);
  if (first === 0 && last === lineCount - 1) return found;
  return { ...found, flat: flat.filter((_, i) => i % lineCount >= first && i % lineCount <= last), lineCount: last - first + 1 };
}

/**
 * The pages fitted together like a jigsaw, whatever order they come in: each page goes beside
 * the page whose lines carry on from it. Separate patterns in one file are stacked.
 */
function anyOrder(tiles: Edges[], group: number[], maxX: number, maxY: number): Found | null {
  const n = tiles.length;
  const everyPair = function* (far: Side, near: Side): Generator<[Cut[], Cut[]]> {
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (a !== b) yield [tiles[a][far], tiles[b][near]];
  };
  const x = tallyPairs(everyPair("right", "left"), maxX);
  const y = tallyPairs(everyPair("bottom", "top"), maxY);
  const matcher = new Matcher(tiles, x.overlap, y.overlap), meeting = new Matcher(tiles, 0, 0);
  // Some rows have an overlap of their own: their lines carry on where the pages stop drawing.
  const between = (a: number, b: number, axis: "x" | "y") => {
    const usual = matcher.between(a, b, axis), meet = meeting.between(a, b, axis);
    return meet.matched >= MIN_MATCHED && usual.matched < meet.matched * SURE ? meet : usual;
  };

  // Each page's neighbour to the right and below: the page it shares the most lines with, when
  // that page agrees.
  const neighbours = (axis: "x" | "y") => {
    const far: Side = axis === "x" ? "right" : "bottom", near: Side = axis === "x" ? "left" : "top";
    const value = (a: number, b: number) => {
      const l = between(a, b, axis);
      const most = Math.max(tiles[a][far].length, tiles[b][near].length);
      return l.matched >= 1 && l.matched >= most * SURE ? l.matched - l.loose * LOOSE_END_COST : -Infinity;
    };
    /** How many pages on from `a` page `b` is, going back to the first after the last. */
    const pagesOn = (a: number, b: number) => (b - a + n) % n;
    const bestAfter = new Array<number>(n).fill(-1), bestBefore = new Array<number>(n).fill(-1);
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) {
        if (a === b) continue;
        const v = value(a, b);
        if (v === -Infinity) continue;
        // Of pages that fit as well (straight lines across several pages fit them all), the ones that follow each other in the file.
        const beats = (a2: number, b2: number) => v > value(a2, b2) || (v === value(a2, b2) && pagesOn(a, b) < pagesOn(a2, b2));
        if (bestAfter[a] < 0 || beats(a, bestAfter[a])) bestAfter[a] = b;
        if (bestBefore[b] < 0 || beats(bestBefore[b], b)) bestBefore[b] = a;
      }
    }
    return bestAfter.map((b, a) => (b >= 0 && bestBefore[b] === a ? b : -1));
  };
  const right = neighbours("x"), below = neighbours("y");

  // Give each page a place by following the neighbours out from one page.
  const place = new Map<number, { x: number; y: number; part: number }>();
  const parts: number[][] = [];
  const left = new Array<number>(n).fill(-1), above = new Array<number>(n).fill(-1);
  right.forEach((b, a) => { if (b >= 0) left[b] = a; });
  below.forEach((b, a) => { if (b >= 0) above[b] = a; });
  for (let start = 0; start < n; start++) {
    if (place.has(start) || (right[start] < 0 && below[start] < 0 && left[start] < 0 && above[start] < 0)) continue;
    const part = parts.length;
    const members = [start];
    place.set(start, { x: 0, y: 0, part });
    for (let k = 0; k < members.length; k++) {
      const a = members[k], at = place.get(a)!;
      const steps: [number, number, number][] = [[right[a], 1, 0], [left[a], -1, 0], [below[a], 0, 1], [above[a], 0, -1]];
      for (const [b, dx, dy] of steps) {
        if (b < 0) continue;
        const seen = place.get(b);
        // Two ways round to a page must agree on where it is.
        if (seen) { if (seen.x !== at.x + dx || seen.y !== at.y + dy) return null; continue; }
        place.set(b, { x: at.x + dx, y: at.y + dy, part });
        members.push(b);
      }
    }
    parts.push(members);
  }
  if (parts.length === 0) return null;

  // Stack the parts, each from the left.
  const cellOf = new Map<string, number>();
  let top = 0, lineCount = 0;
  for (const members of parts) {
    const xs = members.map((m) => place.get(m)!.x), ys = members.map((m) => place.get(m)!.y);
    const x0 = Math.min(...xs), y0 = Math.min(...ys);
    for (const m of members) {
      const at = place.get(m)!;
      const key = `${at.x - x0},${at.y - y0 + top}`;
      if (cellOf.has(key)) return null;
      cellOf.set(key, m);
    }
    lineCount = Math.max(lineCount, Math.max(...xs) - x0 + 1);
    top += Math.max(...ys) - y0 + 1;
  }
  const flat: string[] = [];
  for (let row = 0; row < top; row++) {
    for (let col = 0; col < lineCount; col++) {
      const m = cellOf.get(`${col},${row}`);
      flat.push(m === undefined ? "0" : String(group[m] + 1));
    }
  }
  while (flat[flat.length - 1] === "0") flat.pop();

  let matched = 0, total = 0;
  right.forEach((b, a) => { if (b >= 0) matched += between(a, b, "x").matched; });
  below.forEach((b, a) => { if (b >= 0) matched += between(a, b, "y").matched; });
  for (const t of tiles) total += cutCount(t);
  if (matched < MIN_MATCHED) return null;
  const confidence = matched / Math.max(1, total - matched);
  const after = (next: number[]) => new Map(next.flatMap((b, a) => (b >= 0 ? [[a, b] as const] : [])));
  return {
    flat, lineCount, lineDirection: "column", verticalAlignment: "top",
    overlapX: x.support > 0 ? x.overlap : null,
    overlapY: y.support > 0 ? y.overlap : null,
    confidence,
    joinsBadly: confidence < MIN_CONFIDENCE && joinsBadly(sharedLines(tiles.map((_, i) => i), { x: after(right), y: after(below) }, tiles, matcher)),
  };
}

interface Place { row: number; col: number }

/** The place a label gives, as a letter for the row and a number for the column ("B5"). */
const letterFirst = (text: string): Place | null => (/^[A-Z]\d{1,2}$/.test(text) ? { row: text.charCodeAt(0) - 65, col: Number(text.slice(1)) - 1 } : null);

/**
 * Where a page says it goes by naming what meets at each of its corners: "2B", "2C", "3B" and "3C" on the page in
 * row 2, column B.
 */
function cornerPlace(page: PageOutline): Place | null {
  const corners = page.labels.filter((l) => /^\d{1,2}[A-Z]$/.test(l.text)).map((l) => ({ row: parseInt(l.text) - 1, col: l.text.charCodeAt(l.text.length - 1) - 65 }));
  if (corners.length !== 4) return null;
  const rows = new Set(corners.map((c) => c.row)), cols = new Set(corners.map((c) => c.col));
  const row = Math.min(...rows), col = Math.min(...cols);
  return rows.size === 2 && cols.size > 1 && rows.has(row + 1) && cols.has(col + 1) ? { row, col } : null;
}

/** Where a page says it goes: "row: 2, col: 5", or a letter for the row and a number for the column ("B5"). */
function labelledPlace(page: PageOutline): Place | null {
  const text = page.labels.map((l) => l.text).join(" ");
  const named = text.match(/\brow\W*(\d{1,3})\W+col(?:umn)?\W*(\d{1,3})\b/i);
  if (named) return { row: Number(named[1]) - 1, col: Number(named[2]) - 1 };
  let best: PageLabel | null = null;
  for (const l of page.labels) {
    if (letterFirst(l.text) && (!best || l.size > best.size)) best = l;
  }
  // Only as the page's biggest text: small ones are piece names and sizes.
  if (!best || page.labels.some((l) => l.size > best!.size * 1.5)) return null;
  return letterFirst(best.text);
}

/** The place each page gives in small text, at the same spot on every page. */
function placesAtOneSpot(outlines: PageOutline[], isText: boolean[]): (Place | null)[] {
  let best: (Place | null)[] = outlines.map(() => null), most = 0;
  for (const spot of outlines[isText.indexOf(false)]?.labels ?? []) {
    if (!letterFirst(spot.text)) continue;
    const places = outlines.map((p) => {
      const there = p.labels.find((l) => letterFirst(l.text) && Math.hypot(l.x - spot.x, l.y - spot.y) <= LABEL_SHIFT);
      return there ? letterFirst(there.text) : null;
    });
    const known = places.filter(Boolean).length;
    if (known > most) { best = places; most = known; }
  }
  return best;
}

/** The layouts printed on the pages themselves, for pages whose lines don't settle it (scans have none). */
function fromLabels(outlines: PageOutline[], isText: boolean[], group: number[]): Found[] {
  const swap = (places: (Place | null)[]) => places.map((p) => p && { row: p.col, col: p.row });
  const biggest = outlines.map(labelledPlace), oneSpot = placesAtOneSpot(outlines, isText), corners = outlines.map(cornerPlace);
  // Some patterns have a letter for the column and a number for the row.
  return [biggest, oneSpot, corners, swap(biggest), swap(oneSpot)].flatMap((places) => {
    const known = places.flatMap((p, i) => (p && p.row >= 0 && p.col >= 0 ? [{ ...p, i }] : []));
    const pattern = known.filter((p) => !isText[p.i]);
    if (pattern.length < 2 || pattern.length < isText.filter((t) => !t).length * LABEL_SHARE) return [];
    const lineCount = Math.max(...pattern.map((p) => p.col + 1)), rows = Math.max(...pattern.map((p) => p.row + 1));
    const byCell = new Map(pattern.map((p) => [p.row * lineCount + p.col, p.i]));
    // Names of pieces can look like places, but two pages have the same one, or they don't fill the grid from the first to the last.
    const used = (lineCount - Math.min(...pattern.map((p) => p.col))) * (rows - Math.min(...pattern.map((p) => p.row)));
    if (byCell.size < pattern.length || pattern.length < used * LEAST_FILLED) return [];
    // A page with a lot of text is part of the pattern when it says it goes in a place that would be empty.
    for (const p of known) {
      const cell = p.row * lineCount + p.col;
      if (isText[p.i] && p.col < lineCount && p.row < rows && !byCell.has(cell)) byCell.set(cell, p.i);
    }
    const flat = Array.from({ length: Math.max(...byCell.keys()) + 1 }, (_, cell) => (byCell.has(cell) ? String(group[byCell.get(cell)!] + 1) : "0"));
    return [{
      flat, lineCount, lineDirection: "column" as const, verticalAlignment: "top" as const,
      overlapX: null, overlapY: null, confidence: Math.min(1, pattern.length / isText.filter((t) => !t).length),
    }];
  });
}

/** Each page's row and column in a layout, to tell if two are the same whichever way they're said to run. */
function placesIn({ flat, lineCount, lineDirection, verticalAlignment }: Found): string {
  const lines = Math.ceil(flat.length / lineCount);
  return flat.flatMap((page, cell) => {
    if (page === "0") return [];
    const line = Math.floor(cell / lineCount), along = cell % lineCount;
    const [row, col] = lineDirection === "column" ? [line, along] : [along, line];
    const rows = lineDirection === "column" ? lines : lineCount;
    return [`${page.padStart(4, "0")}:${verticalAlignment === "bottom" ? rows - 1 - row : row},${col}`];
  }).sort().join(" ");
}

/** The sides that meet in a layout that runs across: each page's right and the next one's left ("x"), or its bottom and the top below ("y"). */
function* sideBySide({ flat, lineCount }: Found, tiles: Edges[], group: number[], axis: "x" | "y"): Generator<[Cut[], Cut[]]> {
  const tileAt = (cell: number) => tiles[group.indexOf(Number(flat[cell]) - 1)] as Edges | undefined;
  for (let cell = 0; cell < flat.length; cell++) {
    if (axis === "x" && cell % lineCount === lineCount - 1) continue;
    const a = tileAt(cell), b = tileAt(cell + (axis === "x" ? 1 : lineCount));
    if (a && b) yield axis === "x" ? [a.right, b.left] : [a.bottom, b.top];
  }
}

/**
 * The overlap that puts the registration marks on one side of a page over the same marks on the
 * other side of the next page. Marks are the straight lines most pages have in the same place.
 */
function markOverlap(outlines: PageOutline[], axis: "x" | "y"): number | null {
  const counts = new Map<string, number>();
  for (const p of outlines) {
    const keys = new Set<string>();
    for (let i = 0; i < p.marks.length; i += 4) keys.add(p.marks.slice(i, i + 4).map((v) => Math.round(v * 2) / 2).join(","));
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const need = Math.max(2, Math.ceil(outlines.length * FURNITURE_SHARE));
  const size = axis === "x" ? outlines[0].width : outlines[0].height;
  // Each mark as where it starts along the axis, and the rest of its shape.
  const marks: { at: number; shape: string; long: boolean }[] = [];
  for (const [key, count] of counts) {
    if (count < need) continue;
    const [x0, y0, x1, y1] = key.split(",").map(Number);
    const at = axis === "x" ? x0 : y0, end = axis === "x" ? x1 : y1;
    // A line along the page's very edge is its border: it says the pages meet, not how they overlap.
    if (end - at < 0.01 && (at < 1 || at > size - 1)) continue;
    const length = axis === "x" ? y1 - y0 : x1 - x0;
    marks.push({ at, long: length >= (axis === "x" ? outlines[0].height : outlines[0].width) * LONG_MARK, shape: axis === "x" ? `${x1 - x0},${y0},${y1}` : `${y1 - y0},${x0},${x1}` });
  }
  const votes = new Map<number, number>();
  for (const far of marks) {
    for (const near of marks) {
      if (far.shape !== near.shape || far.at <= size / 2 || near.at >= size / 2) continue;
      const overlap = Math.round(size - (far.at - near.at));
      if (overlap < 0 || overlap > size * MAX_OVERLAP) continue;
      // A line down most of the page is enough by itself: it's where the pages go over each other.
      votes.set(overlap, (votes.get(overlap) ?? 0) + (far.long ? 2 : 1));
    }
  }
  let best: number | null = null, bestVotes = 1;
  for (const [overlap, count] of votes) if (count > bestVotes) { best = overlap; bestVotes = count; }
  return best;
}

/** The pages of the size the pattern is on: the one with the most pages that lines run off, or the most pages. */
function patternSize(pages: PageOutline[]): number[] {
  let best: number[] = [], bestLined = 0;
  for (const { width, height } of pages) {
    const alike = pages.flatMap((p, i) => (Math.abs(p.width - width) <= width * SAME_SIZE && Math.abs(p.height - height) <= height * SAME_SIZE ? [i] : []));
    const lined = alike.filter((i) => pages[i].cuts.length > 0).length;
    if (lined > bestLined || (lined === bestLined && alike.length > best.length)) { best = alike; bestLined = lined; }
  }
  return best;
}

/**
 * Works out how a PDF's pages go together: which pages are pattern, how many to a row, and how
 * far they overlap. It goes by where lines run off each page and carry on on another; for pages
 * whose lines leave doubt (scans have none), by the row and column printed on them. Null when there is nothing to
 * stitch, too little to go on, or it isn't sure: `bestStitching` gives those guesses too.
 */
export function detectStitching(pages: PageOutline[]): StitchGuess | null {
  const guess = bestStitching(pages);
  return guess?.doubtful ? null : guess;
}

/**
 * `detectStitching`, with its best guess marked `doubtful` when it isn't sure. Only for where someone is told to check
 * it. Still null when there is nothing to stitch or too little to go on.
 */
export function bestStitching(pages: PageOutline[]): StitchGuess | null {
  return stitch(pages, patternSize(pages));
}

/** `bestStitching` for the pages of one size, given by their place in the file. */
function stitch(pages: PageOutline[], group: number[]): StitchGuess | null {
  if (group.length < 2) return null;
  const outlines = group.map((i) => pages[i]);
  const { width, height } = outlines[0];
  const furniture = findFurniture(outlines);
  const tiles = outlines.map((p) => edgesOf(p, furniture));
  const maxX = width * MAX_OVERLAP, maxY = height * MAX_OVERLAP;

  const isText = textPages(outlines, tiles);
  const marked = { x: markOverlap(outlines, "x"), y: markOverlap(outlines, "y") };
  let withoutText: StitchGuess | null = null;
  let found = inOrder(tiles, outlines, isText, group, maxX, maxY, marked);
  // With the instructions gone, what's the same on every page of the pattern is easier to see.
  if (found && isText.includes(true)) {
    const placed = new Set(found.flat);
    const kept = group.filter((i) => placed.has(String(i + 1)));
    if (kept.length < group.length) {
      withoutText = stitch(pages, kept);
      if (withoutText && !withoutText.doubtful) return withoutText;
    }
  }
  const own = ownLines(outlines).map((cuts, i) => edgesOf({ ...outlines[i], cuts }, furniture));
  const misses = found !== null && missesJoins(found, tiles, own, group);
  if (!found || found.confidence < SURE || misses) {
    const fitted = anyOrder(tiles, group, maxX, maxY);
    // A layout known to be wrong somewhere gives way to one that isn't, and joins up as many of the lines.
    const lead = misses && fitted && !missesJoins(fitted, tiles, own, group) ? 0 : ANY_ORDER_LEAD;
    if (fitted && fitted.confidence >= (found?.confidence ?? 0) + lead) found = fitted;
  }
  // When the lines leave doubt, pages that all say where they go settle it.
  if (!found || found.confidence < SURE_WITH_LABELS) {
    let most = -1;
    const byLines = found;
    for (const labelled of fromLabels(outlines, isText, group)) {
      const x = tallyPairs(sideBySide(labelled, tiles, group, "x"), maxX), y = tallyPairs(sideBySide(labelled, tiles, group, "y"), maxY);
      if (x.support + y.support <= most) continue;
      most = x.support + y.support;
      // The same layout as the lines give is better told their way, which is the order the pages come in.
      const same = byLines !== null && placesIn(labelled) === placesIn(byLines);
      found = same ? { ...byLines, confidence: labelled.confidence }
        : { ...labelled, overlapX: x.support >= MIN_MATCHED ? x.overlap : null, overlapY: y.support >= MIN_MATCHED ? y.overlap : null };
    }
  }
  const { lineOverlaps, gaps } = found ? ownOverlaps(found, tiles, own, group) : { lineOverlaps: {}, gaps: false };
  const sure = found !== null && (found.confidence >= MIN_CONFIDENCE || found.standsOut === true)
    && !missesJoins(found, tiles, own, group) && !gaps;
  // Of two doubtful guesses, the one with the instructions gone.
  if (!sure && withoutText) return withoutText;
  if (!found || (!sure && found.joinsBadly)) return null;

  // With one row or one column there's only one overlap to find; the marks may give the other.
  const overlapX = found.overlapX ?? marked.x;
  const overlapY = found.overlapY ?? marked.y;
  return {
    pageRange: compressRangeArray(found.flat),
    lineCount: found.lineCount,
    lineDirection: found.lineDirection,
    verticalAlignment: found.verticalAlignment,
    horizontalMargin: Math.round(overlapX ?? overlapY ?? 0),
    verticalMargin: Math.round(overlapY ?? overlapX ?? 0),
    ...(Object.keys(lineOverlaps).length > 0 ? { lineOverlaps } : {}),
    confidence: found.confidence,
    ...(sure ? {} : { doubtful: true as const }),
  };
}
