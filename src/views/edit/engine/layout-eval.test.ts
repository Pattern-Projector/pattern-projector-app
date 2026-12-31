import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { recordCounts } from "@/lib/pattern-geometry/corpus-counts";
import { betweenFiles } from "@/lib/pattern-geometry/corpus-strokes";
import * as Engine from "../engine";
import { openCorpusSvg } from "./corpus-open.testing";
import { drawLayout, fitAndCheck, shareOutside } from "./layout-check.testing";

/**
 * Fit on fabric on real patterns: `npm run layout-eval`. It opens each SVG in corpus/, splits it into pieces, fits them on a few
 * fabrics, and lists what's wrong with where they went (layout-check.testing.ts). Only what must always hold is checked, so no
 * answers are needed. It also counts the pieces laid out by an outline that a lot of the piece is outside of: others can go on top of them.
 *
 * The patterns aren't in the repo, so this only runs when asked. `LAYOUT_ONLY=rothwell` runs only the files with that in their
 * name (or any of several, with commas between), and `LAYOUT_PART=1/8` an eighth of them: all at once don't fit in memory.
 * `LAYOUT_PICTURES=<folder>` draws each layout with something wrong, or every one with `LAYOUT_DRAW_ALL=1`.
 */
const ONLY = process.env.LAYOUT_ONLY?.toLowerCase().split(",");
const [PART, PARTS] = (process.env.LAYOUT_PART ?? "1/1").split("/").map(Number);
const files = !process.env.LAYOUT_EVAL ? [] : fs.readdirSync("corpus").filter((f) => /\.svg$/i.test(f) && (!ONLY || ONLY.some((o) => f.toLowerCase().includes(o)))).sort().filter((_, i) => i % PARTS === PART - 1);
const PICTURES = process.env.LAYOUT_PICTURES;

/** The fabrics tried, one after the other, as a person changing their mind would. */
const FABRICS = [
  { called: "opened out", width: 60, folded: false, nap: false, gap: 0 },
  { called: "folded, with a nap", width: 45, folded: true, nap: true, gap: 0.25 },
  { called: "opened out again", width: 45, folded: false, nap: false, gap: 0.25 },
];

/** More of a piece's lines than this outside its outline, and it's likely the wrong outline. */
const MOST_OUTSIDE = 0.25;

describe.runIf(process.env.LAYOUT_EVAL)("Fit on fabric on real patterns", () => {
  it.each(files)("%s", async (file) => {
    await betweenFiles();
    const scope = openCorpusSvg(file);
    const plan = Engine.runPieceDetection();
    if (plan.pieces.length > 1) Engine.applyPieceDetectionPlan(plan);
    const pieces = Engine.getLayoutPieces().filter((l) => Engine.isCutPiece(l));
    const report: string[] = [];
    const less: Record<string, number> = { "wrong outline": 0 };
    for (const piece of pieces) {
      const share = shareOutside(piece);
      if (share <= MOST_OUTSIDE) continue;
      less["wrong outline"]++;
      report.push(`  wrong outline (${Math.round(share * 100)}% outside): ${piece.name}`);
    }
    let placed = 0;
    for (const { called, ...set } of FABRICS) {
      // Vitest gives up on a test that never pauses.
      await new Promise((done) => setTimeout(done));
      Engine.setFabricFolded(Engine.activeFabric(), set.folded);
      Object.assign(Engine.activeFabric(), set, { length: 0, unit: "in" });
      const result = fitAndCheck();
      placed += result.placed;
      report.push(`  ${called}: ${result.placed} placed, ${result.usedLength.toFixed(1)} in, fitted in ${result.took} ms`);
      for (const problem of result.problems) {
        const kind = problem.split(":")[0];
        less[kind] = (less[kind] ?? 0) + 1;
        report.push(`    ${problem}`);
      }
      if (PICTURES && (result.problems.length > 0 || process.env.LAYOUT_DRAW_ALL)) drawLayout(`${PICTURES}/${`${file.slice(0, 24)} ${called}`.replace(/[^\w-]+/g, "_")}.svg`);
    }
    scope.project.remove();
    console.log([`${file}: ${pieces.length} pieces`, ...report].join("\n"));
    recordCounts("layout", file, { more: { placed }, less });
    expect(true).toBe(true);
  }, 300000);
});
