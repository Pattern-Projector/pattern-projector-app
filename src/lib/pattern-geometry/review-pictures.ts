/**
 * What the review evals write for `npm run review` to show: see scripts/review-answers.mjs, which reads it, and
 * plans/pattern-review.md. Everything is in points, 72 to the inch.
 */
import fs from "node:fs";
import { bboxOf, pointToSegment, polygonArea, polylineLength } from "./polygon";
import type { Point2D } from "./types";

const CORPUS = "corpus";
/** Git-ignored, and each checkout's own, so one branch's results aren't taken for another's. */
const REVIEW = "corpus-review";
type Place = [number, number];

/** Something found: a dart, a notch, a size's outline. */
export interface ReviewItem {
  /** Which it is, where that's more than its place (a size). */
  key?: string;
  /** Where it is, for a mark. */
  at?: Place;
  /** Its shape, to tell whether it changes: places, or lengths. */
  ends: Place[] | number[];
  /** The line it is, to tell whether it's the one someone clicked. */
  line?: Place[];
  /** How to draw it. */
  d?: string;
}

/** What one checker shows of a piece. `piece` is the place in the pattern's pieces of what's drawn under it. */
export interface ReviewPiece {
  piece?: number;
  box?: number[];
  key?: string;
  size?: string;
  outline?: string;
  lines?: string;
  note?: string;
  unsure?: boolean;
  items: ReviewItem[];
}

interface ReviewPattern {
  pieces: { box: number[]; size?: string; outline: string; lines: string; others: string }[];
  kinds: Record<string, ReviewPiece[]>;
}

const round = (n: number) => Math.round(n * 10) / 10;
export const placeOf = (p: Point2D): Place => [round(p.x), round(p.y)];
export const boxOf = (points: readonly Point2D[]): number[] => {
  const { minX, minY, maxX, maxY } = bboxOf(points);
  return [minX, minY, maxX, maxY].map(round);
};
export const drawn = ({ points, closed }: { points: readonly Point2D[]; closed: boolean }) => `M${points.map((p) => placeOf(p).join(" ")).join("L")}${closed ? "Z" : ""}`;

/** An outline's shape in lengths: its box, how far round it is, and how big (as the side of a square). Drawn another way, they're the same. */
export const measured = (outline: readonly Point2D[]): number[] => [...boxOf(outline), round(polylineLength(outline, true)), round(Math.sqrt(polygonArea(outline)))];

/** A line in fewer points, none of it more than `within` away. */
export function simpler(points: readonly Point2D[], within = 3): Point2D[] {
  if (points.length < 3) return [...points];
  const [a, b] = [points[0], points[points.length - 1]];
  let far = 0;
  let at = 0;
  points.forEach((p, i) => {
    const off = pointToSegment(p, a, b).distSq;
    if (off > far) [far, at] = [off, i];
  });
  return far <= within ** 2 ? [a, b] : [...simpler(points.slice(0, at + 1), within).slice(0, -1), ...simpler(points.slice(at), within)];
}

/** The corpus files this run is for, all of them unless REVIEW_PART (like "1/3") says which share. Also drops what was written for files that are gone. */
export function reviewFiles(source: string, passes: RegExp): string[] {
  const files = fs.readdirSync(CORPUS).filter((f) => passes.test(f)).sort();
  // The biggest are shared out first, so the parts take about as long as each other.
  const bySize = [...files].sort((a, b) => fs.statSync(`${CORPUS}/${b}`).size - fs.statSync(`${CORPUS}/${a}`).size);
  const folder = `${REVIEW}/${source}`;
  fs.mkdirSync(folder, { recursive: true });
  for (const old of fs.readdirSync(folder)) if (!files.includes(old.replace(/\.json$/, ""))) fs.rmSync(`${folder}/${old}`, { force: true });
  const [part, parts] = (process.env.REVIEW_PART ?? "1/1").split("/").map(Number);
  return bySize.filter((_, i) => i % parts === part - 1);
}

export function writeReview(source: string, file: string, pattern: ReviewPattern): void {
  fs.writeFileSync(`${REVIEW}/${source}/${file}.json`, JSON.stringify({ file, ...pattern }));
}
