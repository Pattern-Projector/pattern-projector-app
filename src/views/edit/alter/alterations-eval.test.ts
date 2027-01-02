import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { recordCounts } from "@/lib/pattern-geometry/corpus-counts";
import { betweenFiles } from "@/lib/pattern-geometry/corpus-strokes";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { openCorpusSvg } from "../engine/corpus-open.testing";
import { dartsOn, outlineOf } from "./dart-geometry";
import { alterationSteps, replayStep } from "./steps";
import type { AlterMode, BustPatternType, SpreadDirection } from "./types";

/**
 * Alterations on real patterns: `npm run alterations-eval`. It opens each SVG in corpus/, splits it into pieces, makes each
 * alteration on the biggest ones with a usual amount, and lists what breaks. Only what must always hold is checked, so no
 * answers are needed: whether an alteration looks right is for a person to say.
 *
 * The patterns aren't in the repo, so this only runs when asked. `ALTER_ONLY=rothwell` runs only the files with that in their
 * name (or any of several, with commas between), and `ALTER_PART=1/8` an eighth of them: all at once don't fit in memory.
 * `ALTER_TRY=seam` makes only the alterations with that in their name.
 * `ALTER_UNSEEN=1` runs the ones in corpus/unseen instead, to see how a change does on patterns it wasn't made on.
 */
const ONLY = process.env.ALTER_ONLY?.toLowerCase().split(",");
const [PART, PARTS] = (process.env.ALTER_PART ?? "1/1").split("/").map(Number);
const FOLDER = process.env.ALTER_UNSEEN ? "unseen/" : "";
const files = !process.env.ALTER_EVAL ? [] : fs.readdirSync(`corpus/${FOLDER}`).filter((f) => /\.svg$/i.test(f) && (!ONLY || ONLY.some((o) => f.toLowerCase().includes(o)))).sort().filter((_, i) => i % PARTS === PART - 1).map((f) => FOLDER + f);

/** How many of a pattern's pieces are tried, biggest first. */
const PIECES = 4;
/** A piece is at least this big each way, in pattern units: smaller ones are pockets, facings and labels. */
const SMALLEST = 5 * 96;
const IN = 96;

const alter = AlterEngine.alterState;
const def = () => AlterEngine.openDefinition()!;
const layer = (name: string | null) => Engine.paperScope!.project.layers.find((l) => l.name === name);
const amount = (inches: number) => {
  alter.spreadUnit = "in";
  alter.spreadAmount = inches;
};
const drag = (at: Record<string, paper.Point>) => Object.entries(at).forEach(([key, pt]) => def().moveHandle!(key, pt));

interface Try {
  name: string;
  mode: AlterMode;
  preset?: string;
  /** Sets it up as a person would, on the piece's outline. */
  set(outline: paper.Path): void;
  /** Only on a piece with a dart that was found. */
  needsDart?: boolean;
  /** Only on a piece called a sleeve, drawn upright. */
  needsSleeve?: boolean;
  /** Only on a bodice front its marks were put on by hand (BUST_FRONTS), where every other line on the piece is checked too. */
  bust?: true;
  /** The share of the old outline that may move. Left out when any of it may. */
  moves?: number;
  /** How much is added or taken away all along a cut across the piece. A narrow one's area can change by more than its usual share. */
  across?: number;
}

/** A place on the outline's upper edge at a fraction of the way across, and one straight down from it. */
function fromTop(outline: paper.Path, across: number, down: number): [paper.Point, paper.Point] {
  const scope = Engine.paperScope!;
  const { left, top, bottom, width } = outline.bounds;
  const x = left + width * across;
  const line = new scope.Path.Line({ from: [x, top - 10], to: [x, bottom + 10], insert: false });
  const at = outline.getIntersections(line).map((c) => c.point).sort((a, b) => a.y - b.y)[0] ?? outline.getNearestPoint(new scope.Point(x, top));
  return [at, at.add([0, down])];
}

/** A sleeve's marks: the top of the cap, the widest points above the middle, and the middle of the hem. */
function markSleeve(outline: paper.Path) {
  const { top, bottom, height, center } = outline.bounds;
  const points = Array.from({ length: 400 }, (_, i) => outline.getPointAt((outline.length * i) / 400));
  const upper = points.filter((p) => p.y < top + height * 0.6);
  const least = (of: paper.Point[], by: (p: paper.Point) => number) => of.reduce((a, b) => (by(b) < by(a) ? b : a));
  drag({ cap: least(points, (p) => p.y), left: least(upper, (p) => p.x), right: least(upper, (p) => -p.x), hem: outline.getNearestPoint(new (Engine.paperScope!.Point)(center.x, bottom)) });
}

type Spot = [across: number, down: number];

/**
 * Bodice fronts with the bust marks put on by hand, as a person would: nothing on a pattern says where the bust point is.
 * Each mark is how far across and down the cutting line's box it is.
 */
const BUST_FRONTS: { file: string; piece: string; marks: Record<string, Spot> }[] = [
  {
    file: "evergreen", piece: "FRONT",
    marks: { apex: [0.691, 0.417], cfNeck: [0.997, 0.125], neckPoint: [0.795, 0.086], shoulderPoint: [0.503, 0.038], armholePoint5: [0.281, 0.293], armholePoint1: [0.002, 0.373], waistCenter: [0.997, 0.611], waistSide: [0.008, 0.611], sideDartPoint: [0.300, 0.450], sideDartUpper: [0.005, 0.470], sideDartLower: [0.007, 0.500], waistDartPoint: [0.691, 0.470], waistDartLeft: [0.730, 0.611], waistDartRight: [0.655, 0.611] },
  },
  {
    file: "bluse-schnitt", piece: "Vordert teil 1",
    marks: { apex: [0.569, 0.454], cfNeck: [1.001, 0.114], neckPoint: [0.609, 0.007], shoulderPoint: [0.434, 0.041], armholePoint5: [0.259, 0.216], armholePoint1: [0.057, 0.350], waistCenter: [1.001, 0.729], waistSide: [0.021, 0.729], sideDartPoint: [0.200, 0.454], sideDartUpper: [0.005, 0.441], sideDartLower: [0.037, 0.512], waistDartPoint: [0.569, 0.520], waistDartLeft: [0.610, 0.729], waistDartRight: [0.530, 0.729] },
  },
  {
    file: "bluse-schnitt", piece: "Vorderteil 2",
    marks: { apex: [0.830, 0.440], cfNeck: [0.971, 0.011], neckPoint: [0.963, 0.004], shoulderPoint: [0.672, 0.032], armholePoint5: [0.499, 0.209], armholePoint1: [0.107, 0.334], waistCenter: [0.971, 0.726], waistSide: [0.036, 0.726], sideDartPoint: [0.390, 0.440], sideDartUpper: [0.000, 0.424], sideDartLower: [0.060, 0.499], waistDartPoint: [0.830, 0.520], waistDartLeft: [0.870, 0.726], waistDartRight: [0.790, 0.726] },
  },
];
const bustFront = (file: string, piece: string) => BUST_FRONTS.find((b) => file.toLowerCase().includes(b.file) && piece.startsWith(b.piece));

/** A bust adjustment past the waist, in one style, with the marks where they were put by hand. */
const bustTry = (style: BustPatternType, called: string, direction: SpreadDirection): Try => ({
  name: `${direction === "add" ? "full" : "small"} bust, ${called}`, mode: "bust_adjustment", bust: true,
  set: (outline) => {
    const { left, top, width, height } = outline.bounds;
    const front = BUST_FRONTS.find((b) => alter.originalLayerName?.startsWith(b.piece))!;
    AlterEngine.setBustPatternType(style);
    AlterEngine.setBustEndsAtWaist(false);
    // The dart's marks are only on the template in a style with that dart.
    for (const [key, [x, y]] of Object.entries(front.marks)) AlterEngine.updateBustHandle(key, new (Engine.paperScope!.Point)(left + x * width, top + y * height));
    AlterEngine.settleBustMarks();
    amount(direction === "add" ? 2 : 1);
    alter.spreadDirection = direction;
  },
});

const TRIES: Try[] = [
  ...(["add", "remove"] as const).flatMap((direction) => [
    bustTry("darted", "side dart", direction),
    bustTry("dartless", "no dart", direction),
    bustTry("waist_dart", "waist dart", direction),
    bustTry("waist_darted", "both darts", direction),
  ]),
  { name: "lengthen", mode: "slash_spread", preset: "lengthen", across: IN, set: () => amount(1) },
  { name: "shorten", mode: "slash_spread", preset: "lengthen", across: IN, set: () => { amount(1); alter.spreadDirection = "remove"; } },
  { name: "slash and spread", mode: "slash_spread", set: () => amount(1) },
  { name: "deepen a dart", mode: "dart", preset: "change", needsDart: true, set: () => amount(0.5) },
  { name: "move a dart", mode: "dart", preset: "move", needsDart: true, set: () => AlterEngine.setMovePart(1) },
  {
    name: "new dart", mode: "dart", moves: 0.7,
    set: (outline) => {
      const [seam, point] = fromTop(outline, 0.4, 3 * IN);
      drag({ seam, point });
      amount(0.75);
    },
  },
  {
    name: "fish-eye dart", mode: "dart", preset: "fishEye", moves: 0.05,
    set: (outline) => {
      const [seam] = fromTop(outline, 0.5, 0);
      const long = outline.bounds.bottom - seam.y;
      drag({ end0: seam.add([0, long * 0.3]), end1: seam.add([0, long * 0.7]) });
      amount(0.5);
    },
  },
  { name: "full bicep", mode: "bicep_adjustment", needsSleeve: true, set: (outline) => { markSleeve(outline); amount(1); } },
  { name: "sleeve cap", mode: "cap_fit", needsSleeve: true, set: (outline) => { markSleeve(outline); amount(0.5); } },
  { name: "add a seam", mode: "add_seam", set: () => {} },
];

/** Every line on a layer, to tell whether it changed. */
const drawnOn = (l: paper.Layer) =>
  l.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }).map((i) => (i as paper.Path).pathData).join("|");

/** Lines this close together lie on each other, in pattern units, and how far along from where they meet they're followed to see whether they part. */
const ON_LINE = 0.3;
const FOLLOWED = 32;

/** A quick way to the point at any distance along a closed outline: asking paper for each is slow on one with a lot of points. */
function alongOutline(outline: paper.Path): (offset: number) => paper.Point {
  const at: number[] = [];
  const points: paper.Point[] = [];
  let from = 0;
  for (const curve of outline.curves) {
    const { length } = curve;
    const steps = curve.hasHandles() ? Math.max(1, Math.ceil(length / 2)) : 1;
    for (let i = 0; i < steps; i++) {
      at.push(from + (length * i) / steps);
      points.push(i === 0 ? curve.point1 : curve.getPointAt((length * i) / steps));
    }
    from += length;
  }
  at.push(from);
  points.push(outline.curves[outline.curves.length - 1].point2);
  return (offset) => {
    const o = ((offset % from) + from) % from;
    let [low, high] = [0, at.length - 1];
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (at[mid] <= o) low = mid;
      else high = mid;
    }
    const [a, b] = [points[low], points[high]];
    return a.add(b.subtract(a).multiply((o - at[low]) / (at[high] - at[low] || 1)));
  };
}

/** Whether an outline goes through itself where it meets itself. Where it goes out along a notch and back the same way, it lies on itself and never parts. */
function goesThrough(at: (offset: number) => paper.Point, c: paper.CurveLocation): boolean {
  const ways = [c.offset, c.intersection.offset];
  for (let d = 1; d <= FOLLOWED; d *= 2) {
    const near = ways.map((o) => Array.from({ length: 65 }, (_, i) => at(o + ((i - 32) / 32) * d * 1.5)));
    const isOff = (p: paper.Point, line: paper.Point[]) =>
      line.slice(1).every((b, i) => {
        const a = line[i];
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) > ON_LINE;
      });
    if (ways.every((o, i) => [o - d, o + d].every((end) => isOff(at(end), near[1 - i])))) return true;
  }
  return false;
}

/** Where an outline crosses itself. */
function crossingsOf(outline: paper.Path): paper.CurveLocation[] {
  const met = outline.getIntersections(outline, (c: paper.CurveLocation) => c.isCrossing());
  const at = met.length > 0 ? alongOutline(outline) : null;
  return at ? met.filter((c) => goesThrough(at, c)) : [];
}

/** How often it does. Not by the pivot of a spread, where the clipped seam allowance laps over. */
const crossings = (outline: paper.Path, pivot?: paper.Point | null) => crossingsOf(outline).filter((c) => !(pivot && c.point.getDistance(pivot) < IN)).length;

/** A piece's other lines that go along its cutting line (the same line drawn again) or round the piece like it does (another size). */
function linesLikeIt(l: paper.Layer, outline: paper.Path): paper.Path[] {
  const isRound = (p: paper.Path) => p.closed && p.bounds.width > outline.bounds.width * 0.5 && p.bounds.height > outline.bounds.height * 0.5;
  return (l.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }) as paper.Path[]).filter((p) => p.id !== outline.id && isRound(p));
}

/** How much of `line`, in pattern units, runs along `outline`. */
function lengthOn(line: paper.Path, outline: paper.Path): number {
  const n = 200;
  let on = 0;
  for (let i = 0; i < n; i++) {
    const pt = line.getPointAt((line.length * i) / n);
    if (outline.getNearestPoint(pt).getDistance(pt) < 1) on++;
  }
  return (line.length * on) / n;
}

/** What happened to the other lines like a piece's cutting line: whether they still lie along it as much as they did, and don't cross themselves. */
function othersBroke(before: paper.Path[], was: paper.Path, after: paper.Path[], now: paper.Path): string[] {
  const broke: string[] = [];
  const total = (lines: paper.Path[], of: (p: paper.Path) => number) => lines.reduce((sum, p) => sum + of(p), 0);
  if (total(after, crossings) > total(before, crossings)) broke.push("another size crosses itself");
  if (total(after, (p) => lengthOn(p, now)) < total(before, (p) => lengthOn(p, was)) * 0.9) broke.push("lines along the cutting line came away from it");
  if (after.length < before.length) broke.push("another size came apart");
  return broke;
}

/** The share of the old outline that isn't on the new one any more. */
function shareMoved(before: paper.Path, after: paper.Path): number {
  const n = 100;
  let off = 0;
  for (let i = 0; i < n; i++) if (after.getNearestPoint(before.getPointAt((before.length * i) / n)).getDistance(before.getPointAt((before.length * i) / n)) > 1) off++;
  return off / n;
}

/** With `ALTER_PICTURES=<folder>`, a drawing of each one that broke: before in grey, after in blue, and where it crosses itself in red. */
function picture(file: string, before: paper.Path, after: paper.Path[]) {
  const folder = process.env.ALTER_PICTURES;
  if (!folder || after.length === 0) return;
  const box = after.reduce((b, p) => b.unite(p.bounds), before.bounds).expand(IN);
  const line = (p: paper.Path, colour: string) => `<path d="${p.pathData}" fill="none" stroke="${colour}" stroke-width="4"/>`;
  const spots = after.flatMap(crossingsOf).map((c) => `<circle cx="${c.point.x}" cy="${c.point.y}" r="25" fill="none" stroke="red" stroke-width="6"/>`);
  fs.writeFileSync(`${folder}/${file.replace(/[^\w-]+/g, "_")}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x} ${box.y} ${box.width} ${box.height}"><rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" fill="white"/>${line(before, "#aaa")}${after.map((p) => line(p, "#06c")).join("")}${spots.join("")}</svg>`);
}

interface Tried {
  /** What must always hold and didn't. */
  broke: string[];
  /** It couldn't be done here, and said so or offered nothing to apply. */
  couldNot?: true;
}

function tryOn(file: string, name: string, t: Try): Tried {
  const scope = Engine.paperScope!;
  const piece = layer(name)!;
  const outline = outlineOf(piece)!.clone({ insert: false }) as paper.Path;
  const before = { drawn: drawnOn(piece), crossings: crossings(outline), layers: scope.project.layers.map((l) => l.name).join("|") };
  const like = t.bust ? linesLikeIt(piece, outlineOf(piece)!).map((p) => p.clone({ insert: false }) as paper.Path) : [];
  const others = new Map(scope.project.layers.filter((l) => l !== piece).map((l) => [l.name, drawnOn(l)]));
  const broke: string[] = [];
  // In view, as it would be: a cut starts in the middle of what's on screen.
  const zoom = Math.min(700 / outline.bounds.width, 700 / outline.bounds.height);
  scope.view.zoom = Engine.settings.zoom = zoom;
  scope.view.center = outline.bounds.center;
  const open = () => {
    Engine.settings.activeLayerName = name;
    AlterEngine.startAlteration(t.mode, t.preset);
    t.set(outline);
    AlterEngine.refreshAlteration();
  };

  open();
  const isReady = AlterEngine.isAlterationReady();
  AlterEngine.cancelAlteration();
  if (drawnOn(piece) !== before.drawn || !piece.visible) broke.push("cancel didn't put the piece back");
  if (scope.project.layers.map((l) => l.name).join("|") !== before.layers) broke.push("cancel left a piece behind, or took one");
  if (!isReady) return { broke, couldNot: true };

  open();
  const pivot = t.name === "slash and spread" ? outline.getNearestPoint(alter.slashStart!) : null;
  AlterEngine.commitAlteration();
  if (alter.mode !== "none") {
    AlterEngine.cancelAlteration();
    return { broke: [...broke, "Apply was offered, but did nothing"] };
  }
  const made = scope.project.layers.filter((l) => l.visible && !others.has(l.name) && l !== piece);
  if (made.length === 0) broke.push("made no piece");
  for (const l of made) {
    const lines = l.getItems({ match: (i: paper.Item) => i.className === "Path" }) as paper.Path[];
    if (lines.some((p) => p.segments.some((s) => ![s.point.x, s.point.y, s.handleIn.x, s.handleIn.y, s.handleOut.x, s.handleOut.y].every(Number.isFinite)))) broke.push("a line has no real place");
    const now = outlineOf(l);
    if (!now) {
      broke.push("no cutting line any more");
      continue;
    }
    if (crossings(now, pivot) > before.crossings) broke.push("the cutting line crosses itself");
    if (t.bust) broke.push(...othersBroke(like, outline, linesLikeIt(l, now), now));
    if (made.length === 1) {
      const change = Math.abs(now.area) / Math.abs(outline.area);
      const along = ((t.across ?? 0) * outline.bounds.topLeft.getDistance(outline.bounds.bottomRight)) / Math.abs(outline.area);
      if (change < 1 - Math.max(0.4, along) || change > 1 + Math.max(0.6, along)) broke.push(`the area changed to ${Math.round(change * 100)}%`);
      const moved = shareMoved(outline, now);
      if (t.moves !== undefined && moved > t.moves) broke.push(`${Math.round(moved * 100)}% of the cutting line moved`);
      if (moved === 0 && drawnOn(l) === before.drawn) broke.push("nothing changed");
    }
  }
  if (made.length > 1 && t.name === "add a seam") {
    const total = made.reduce((sum, l) => sum + Math.abs(outlineOf(l)?.area ?? 0), 0);
    if (total < Math.abs(outline.area) * 0.98) broke.push("the two pieces don't add up to the one");
  }
  // Done again from its saved settings, as when the pattern is opened and an earlier step is changed.
  const step = made.length === 1 ? alterationSteps(made[0])[0] : undefined;
  if (step) {
    const again = replayStep(name, step);
    const [a, b] = [again && outlineOf(again), outlineOf(made[0])];
    if (!again) broke.push("couldn't be done again from what was saved");
    else if (!a || !b || Math.abs(Math.abs(a.area) - Math.abs(b.area)) > Math.abs(b.area) * 0.001) broke.push("done again, it's different");
    again?.remove();
  }
  for (const [other, drawn] of others) if (!layer(other) || drawnOn(layer(other)!) !== drawn) broke.push(`changed another piece`);
  if (drawnOn(piece) !== before.drawn) broke.push("changed the original it keeps");
  if (broke.length > 0) picture(`${file.slice(0, 12)} ${name} ${t.name}`, outline, made.flatMap((l) => outlineOf(l) ?? []));
  for (const l of made) l.remove();
  piece.visible = true;
  return { broke: [...new Set(broke)] };
}

const isSleeve = (name: string) => /sleeve|manche|ärmel/i.test(name);

describe.runIf(process.env.ALTER_EVAL)("alterations on real patterns", () => {
  afterEach(() => AlterEngine.cancelAlteration());

  it.each(files)("%s", async (file) => {
    await betweenFiles();
    const scope = openCorpusSvg(file);
    const plan = Engine.runPieceDetection();
    if (plan.pieces.length > 1) Engine.applyPieceDetectionPlan(plan);
    const pieces = Engine.getLayoutPieces()
      .flatMap((l) => {
        const outline = outlineOf(l);
        return outline?.closed && Math.min(outline.bounds.width, outline.bounds.height) > SMALLEST ? [{ name: l.name, area: Math.abs(outline.area), hasDart: dartsOn(l).length > 0 }] : [];
      })
      .sort((a, b) => b.area - a.area);
    // The fronts with bust marks, the biggest, and the biggest with darts and sleeves.
    const tried = [...new Set([...pieces.filter((p) => bustFront(file, p.name)), ...pieces.slice(0, PIECES), ...pieces.filter((p) => p.hasDart).slice(0, 2), ...pieces.filter((p) => isSleeve(p.name)).slice(0, 2)])];
    const less: Record<string, number> = {};
    const more: Record<string, number> = { "pieces altered": tried.length };
    const report: string[] = [];
    for (const { name, hasDart } of tried) {
      // Vitest gives up on a test that never pauses.
      await new Promise((done) => setTimeout(done));
      for (const t of TRIES) {
        if (process.env.ALTER_TRY && !t.name.includes(process.env.ALTER_TRY)) continue;
        if ((t.bust && !bustFront(file, name)) || (t.needsDart && !hasDart) || (t.needsSleeve && !isSleeve(name))) continue;
        let result: Tried;
        try {
          result = tryOn(file, name, t);
        } catch (e) {
          result = { broke: [`failed: ${(e as Error).message} (${(e as Error).stack?.split("\n").find((l) => l.includes("/src/") && !l.includes("eval"))?.trim().replace(/.*\/src\//, "") ?? ""})`] };
          AlterEngine.cancelAlteration();
          for (const l of [...scope.project.layers]) if (l.data?.isAlteredLayer) l.remove();
          layer(name)!.visible = true;
        }
        if (result.couldNot) report.push(`  ${name}: ${t.name}: couldn't be done`);
        for (const b of result.broke) report.push(`  ${name}: ${t.name}: ${b}`);
        less[`${t.name}: broke`] = (less[`${t.name}: broke`] ?? 0) + (result.broke.length > 0 ? 1 : 0);
        if (!result.couldNot && result.broke.length === 0) more[`${t.name}: fine`] = (more[`${t.name}: fine`] ?? 0) + 1;
      }
    }
    scope.project.remove();
    console.log([`${file}: ${tried.length} of ${pieces.length} pieces`, ...report].join("\n"));
    recordCounts("alterations", file, { more, less });
    expect(true).toBe(true);
  }, 300000);
});
