import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { detectPieces } from "./pieces";
import { bboxOf, distanceToPolygon, signedArea } from "./polygon";
import type { Point2D, Stroke } from "./types";
import { recordCounts } from "./corpus-counts";
import {
  betweenFiles,
  corpusSizes,
  pdfPages,
  readStrokes,
  savedSvgStrokes,
  svgPages,
} from "./corpus-strokes";
import { sizeMarks, sizeOutlines, type SizeOutline } from "./size-outlines";
import {
  cornersOf,
  matchNotches,
  matchOutlines,
  notchHits,
  pointAtPlace,
  sameInOrder,
  type OutlineMatch,
} from "./match-sizes";
import { blendPiece } from "./blend-sizes";

/**
 * Whether the sizes of each piece can be blended, on the pattern corpus: `npm run grade-eval`. The
 * patterns aren't in the repo, so this only runs when asked. Blending one size into the next needs
 * each size's outline closed, and the same corners and notches on every size, in the same order.
 * For each SVG in corpus/ (from the import view, or saved by the app) it takes the pattern's size
 * layers as the sizes, or the guessed cut styles when it has none. It finds each size's pieces as
 * showing one size does (closed with the lines all sizes share), groups them into pieces, and
 * reports for each piece: which sizes closed, which needed a shared line or a gap bridged, and the
 * corners and notches each size has. It also writes corpus/grade-eval/<file>.svg, with
 * corners in red, notches in blue, the pieces that don't match numbered in orange and (with
 * GRADE_ONLY) each size's lines that didn't close in purple, to check by eye.
 *
 * `GRADE_ONLY=cedar npm run grade-eval` runs only the files with that in their name, and also reads
 * PDFs (laid out with auto stitch and processed as the import view does).
 */
const CORPUS = "corpus";
const OVERLAY = `${CORPUS}/grade-eval`;
const ONLY = process.env.GRADE_ONLY?.toLowerCase();

/** One size's outline of a piece, and what's on it. */
interface ReportOutline extends SizeOutline {
  corners: Point2D[];
  notches: Point2D[];
}

/** A piece: each size's outline of it, largest first. */
interface PieceReport {
  outlines: ReportOutline[];
  missing: number[];
  cornersMatch: boolean;
  notchesMatch: boolean;
  /** Why a size couldn't be matched to the next one down, for each pair that couldn't. */
  matchFailures: string[];
}

/** Whether giving the corners the app matched by hand blends the two sizes the same. */
function sameByHand(a: SizeOutline, b: SizeOutline, match: OutlineMatch): boolean {
  const corners = match.a.corners.map((_, i) => ({ 1: pointAtPlace(match, "a", i), 0: pointAtPlace(match, "b", i) }));
  const sizes = [{ size: 1, loop: a.loop }, { size: 0, loop: b.loop }];
  const [found, given] = [blendPiece(sizes, () => 0.5), blendPiece(sizes, () => 0.5, undefined, corners)];
  if (!("outline" in found) || !("outline" in given)) return false;
  // Where the outline starts can differ, so each point is looked for along the other.
  return found.outline.every((p) => distanceToPolygon(p, given.outline) < 0.5);
}

/** The overlay: every line in grey, the outlines in black, corners in red, notches in blue, what stayed open in purple, and the pieces that don't match numbered. */
function overlay(
  strokes: readonly Stroke[],
  reports: readonly PieceReport[],
  open: readonly Point2D[][]
): string {
  const all = strokes.flatMap((s) => s.polylines.flatMap((pl) => pl.points));
  const box = bboxOf(all);
  const pathOf = (pts: readonly Point2D[], closed: boolean) =>
    `M${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}${
      closed ? "Z" : ""
    }`;
  const grey = strokes
    .flatMap((s) => s.polylines.map((pl) => pathOf(pl.points, pl.closed)))
    .join("");
  const outlines = reports
    .flatMap((r) => r.outlines.map((o) => pathOf(o.loop.points, true)))
    .join("");
  const dots = (pts: readonly Point2D[], colour: string, r: number) =>
    pts
      .map(
        (p) =>
          `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(
            1
          )}" r="${r}" fill="${colour}"/>`
      )
      .join("");
  const marks = reports
    .flatMap((r) =>
      r.outlines.map(
        (o) => dots(o.corners, "#e00", 3) + dots(o.notches, "#06f", 2.5)
      )
    )
    .join("");
  const openLines = open.map((pts) => pathOf(pts, false)).join("");
  const labels = reports
    .map((r, i) => {
      if (
        r.cornersMatch &&
        r.notchesMatch &&
        r.missing.length === 0 &&
        r.matchFailures.length === 0
      )
        return "";
      const { bbox } = r.outlines[0].loop;
      return `<text x="${bbox.minX}" y="${
        bbox.minY - 6
      }" font-size="36" fill="#f80">${i}</text>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.minX - 40} ${
    box.minY - 40
  } ${box.maxX - box.minX + 80} ${
    box.maxY - box.minY + 80
  }"><path fill="none" stroke="#bbb" stroke-width="0.5" d="${grey}"/><path fill="none" stroke="#000" stroke-width="0.8" d="${outlines}"/><path fill="none" stroke="#e0f" stroke-width="2" d="${openLines}"/>${marks}${labels}</svg>`;
}

/** Running totals over the corpus. */
const totals = {
  pieces: 0,
  oneSize: 0,
  allClosed: 0,
  shared: 0,
  bridged: 0,
  cornersMatch: 0,
  notchesMatch: 0,
  both: 0,
  matched: 0,
  pairs: 0,
  pairsMatched: 0,
  /** Those with two corners or more, and those that come out the same with the same corners given by hand. */
  byHand: 0,
  sameByHand: 0,
};
/** How often each reason came up that two neighbouring sizes couldn't be matched, over the corpus. */
const matchFailed = new Map<string, number>();

/** The report lines for one pattern, and its overlay. */
function analyse(file: string, read: ReturnType<typeof readStrokes>): string[] {
  const t0 = Date.now();
  const { dashed } = read;
  const { strokes, sizeKeys, by } = corpusSizes(read);
  const report = [
    `${file}: ${strokes.length} lines, ${sizeKeys.length} sizes by ${by}`,
  ];
  const before = { ...totals };
  const record = () =>
    recordCounts("grade", file, {
      more: {
        "pieces with every size closed": totals.allClosed - before.allClosed,
        "pieces with corners that match": totals.cornersMatch - before.cornersMatch,
        "pieces with notches that match": totals.notchesMatch - before.notchesMatch,
        "pieces with every size matched": totals.matched - before.matched,
        "pairs of sizes that match": totals.pairsMatched - before.pairsMatched,
      },
      same: {
        sizes: sizeKeys.length,
        pieces: totals.pieces - before.pieces,
        "pieces in one size only": totals.oneSize - before.oneSize,
        "pieces with gaps bridged": totals.bridged - before.bridged,
      },
    });
  if (sizeKeys.length < 2) {
    record();
    return [...report, "  only one size: nothing to blend"];
  }
  report.push(
    `  sizes: ${sizeKeys
      .map(
        (k, i) => `${i + 1}=${k.replace(/^(path__|size )/, "").slice(0, 24)}`
      )
      .join(", ")}`
  );

  // Each size on its own, closed with the lines every size shares, as showing one size does.
  const open: Point2D[][] = [];
  if (ONLY)
    for (const key of sizeKeys)
      open.push(
        ...detectPieces(strokes, [key]).openChains.map((c) => c.points)
      );
  const { pieces, outlineStrokeIds } = sizeOutlines(strokes, sizeKeys);
  const marks = sizeMarks(strokes, { pieces, outlineStrokeIds }, sizeKeys, (s) => !dashed.get(s.styleKey));

  const reports: PieceReport[] = pieces.map(({ outlines: sized, missing }) => {
    const group = sized.map((o) => ({
      ...o,
      corners: cornersOf(o.loop.points),
      // As the app does: the notches drawn in an outline are matched with it (see `withNotches`).
      notches: notchHits(o.loop, o.size, marks).map((h) => h.p),
    }));
    // Each size against the next one down.
    let cornersMatch = true;
    let notchesMatch = true;
    const matchFailures: string[] = [];
    for (let i = 0; i + 1 < group.length; i++) {
      const a = group[i];
      const b = group[i + 1];
      const sameWay =
        Math.sign(signedArea(a.loop.points)) ===
        Math.sign(signedArea(b.loop.points));
      cornersMatch &&= sameInOrder(a.corners, b.corners, sameWay);
      notchesMatch &&= sameInOrder(a.notches, b.notches, sameWay);
      const match = matchOutlines(a.loop, b.loop);
      if ("reason" in match)
        matchFailures.push(
          match.reason + (match.counts ? ` ${match.counts.join(" v ")}` : "")
        );
      else if (!matchNotches(match, a.notches, b.notches))
        matchFailures.push("notch-count");
    }
    return {
      outlines: group,
      missing,
      cornersMatch,
      notchesMatch,
      matchFailures,
    };
  });

  for (const [i, r] of reports.entries()) {
    const { bbox } = r.outlines[0].loop;
    const where = `at ${(bbox.minX / 72).toFixed(0)},${(bbox.minY / 72).toFixed(
      0
    )} in, ${((bbox.maxX - bbox.minX) / 72).toFixed(0)}x${(
      (bbox.maxY - bbox.minY) /
      72
    ).toFixed(0)} in`;
    totals.pieces++;
    if (r.outlines.length < 2) {
      totals.oneSize++;
      report.push(
        `  piece ${i} ${where}: one size only (${r.outlines[0].size + 1})`
      );
      continue;
    }
    const shared = r.outlines.filter((o) => o.shared).length;
    const bridged = r.outlines.filter(
      (o) => o.loop.bridgedGaps.length > 0
    ).length;
    if (r.missing.length === 0) totals.allClosed++;
    if (shared > 0) totals.shared++;
    if (bridged > 0) totals.bridged++;
    if (r.cornersMatch) totals.cornersMatch++;
    if (r.notchesMatch) totals.notchesMatch++;
    if (r.cornersMatch && r.notchesMatch) totals.both++;
    if (r.matchFailures.length === 0) totals.matched++;
    // Any two sizes can be picked to blend between, not only neighbours.
    r.outlines.forEach((a, k) => {
      for (const b of r.outlines.slice(k + 1)) {
        totals.pairs++;
        const match = matchOutlines(a.loop, b.loop);
        if ("reason" in match) continue;
        totals.pairsMatched++;
        if (match.a.corners.length < 2) continue;
        totals.byHand++;
        if (sameByHand(a, b, match)) totals.sameByHand++;
      }
    });
    for (const why of new Set(r.matchFailures.map((w) => w.split(" ")[0])))
      matchFailed.set(why, (matchFailed.get(why) ?? 0) + 1);
    const counts = (pick: (o: ReportOutline) => Point2D[]) => {
      const n = r.outlines.map((o) => pick(o).length);
      return n.every((c) => c === n[0]) ? `${n[0]} on each` : n.join(",");
    };
    report.push(
      `  piece ${i} ${where}: ${r.outlines.length} sizes` +
        (r.missing.length
          ? `, MISSING ${r.missing.map((n) => n + 1).join(",")}`
          : "") +
        (shared ? `, ${shared} closed with shared lines` : "") +
        (bridged ? `, ${bridged} with gaps bridged` : "") +
        `; corners ${counts((o) => o.corners)}${
          r.cornersMatch ? "" : " DIFFER"
        }` +
        `; notches ${counts((o) => o.notches)}${
          r.notchesMatch ? "" : " DIFFER"
        }` +
        (r.matchFailures.length
          ? `; NO MATCH (${r.matchFailures.join(", ")})`
          : "")
    );
  }
  record();
  report.push(`  (${Date.now() - t0} ms)`);
  fs.writeFileSync(
    `${OVERLAY}/${file.replace(/\.(svg|pdf)$/i, "")}.svg`,
    overlay(strokes, reports, open)
  );
  return report;
}

describe.runIf(process.env.GRADE_EVAL)(
  "blending sizes, on the pattern corpus",
  () => {
    it("reports whether each piece's sizes match up", async () => {
      const report: string[] = [];
      fs.mkdirSync(OVERLAY, { recursive: true });
      const files = fs.readdirSync(CORPUS).sort();
      const wanted = (f: string) => !ONLY || f.toLowerCase().includes(ONLY);
      for (const file of files.filter((f) => /\.svg$/i.test(f) && wanted(f))) {
        await betweenFiles();
        const svg = fs.readFileSync(`${CORPUS}/${file}`, "utf8");
        const pages = svgPages(svg);
        report.push(
          ...analyse(
            file,
            pages.length > 0 ? readStrokes(pages) : savedSvgStrokes(svg)
          )
        );
      }
      // PDFs only when asked for by name: reading them is slow.
      for (const file of files.filter(
        (f) => ONLY && /\.pdf$/i.test(f) && wanted(f)
      )) {
        report.push(
          ...analyse(file, readStrokes(await pdfPages(`${CORPUS}/${file}`)))
        );
      }
      const t = totals;
      const graded = t.pieces - t.oneSize;
      report.push(
        "",
        `${t.pieces} pieces, ${t.oneSize} with one outline only. Of the other ${graded}:`,
        `  every size closed: ${t.allClosed}`,
        `  a size shares another size's lines: ${t.shared}`,
        `  a gap bridged: ${t.bridged}`,
        `  corners match: ${t.cornersMatch}`,
        `  notches match: ${t.notchesMatch}`,
        `  both match: ${t.both}`,
        `  matchOutlines pairs every size and its notches: ${t.matched}`,
        `  any two sizes whose outlines match: ${t.pairsMatched} of ${t.pairs}`,
        `  the same with their corners matched by hand: ${t.sameByHand} of ${t.byHand}`,
        ...[...matchFailed].map(([why, n]) => `    ${why}: ${n} pieces`)
      );
      console.log(report.join("\n"));
      expect(report.length).toBeGreaterThan(0);
    }, 900000);
  }
);
