import { describe, it, expect } from "vitest";
import { recordCounts } from "@/lib/pattern-geometry/corpus-counts";
import { betweenFiles } from "@/lib/pattern-geometry/corpus-strokes";
import { bboxOf } from "@/lib/pattern-geometry/polygon";
import { boxOf, drawn, measured, reviewFiles, writeReview, type ReviewPiece } from "@/lib/pattern-geometry/review-pictures";
import { planCleanUp } from "./clean-up";
import { flatPoints } from "./clean-outline";
import { openCorpusSvg } from "./corpus-open.testing";
import { pathsInLayer } from "./piece-detect";

/**
 * The outlines Clean up would draw, for Courtney to say if they follow the old lines: `npm run review` runs this and shows them.
 * One size of each piece: one the app wants looked at if there is one, or else the middle one. `REVIEW_PART=1/6` does a sixth of
 * the patterns: all of them at once don't fit in memory.
 */
/** Pattern units, 96 to the inch, to points. */
const TO_POINTS = 72 / 96;

const files = process.env.REVIEW_CLEAN_UP ? reviewFiles("clean-up", /\.svg$/i) : [];
const inPoints = (path: paper.Path) => flatPoints(path).map((p) => ({ x: p.x * TO_POINTS, y: p.y * TO_POINTS }));

describe.runIf(process.env.REVIEW_CLEAN_UP)("cleaned up outlines, for review", () => {
  it.each(files)("%s", async (file) => {
    await betweenFiles();
    const scope = openCorpusSvg(file);
    const plan = planCleanUp();
    const pieces: ReviewPiece[] = plan.layers.flatMap(({ found, pieces: planned }) =>
      planned.flatMap(({ outlines, unclosed }) => {
        const made = outlines.filter((o) => o.clean);
        if (made.length === 0) return [];
        const shown = made.find((o) => o.look) ?? made[Math.floor(made.length / 2)];
        const outline = inPoints(shown.clean!.path);
        const old = shown.outline.loop.strokeIds.flatMap((id) => pathsInLayer(found.items.get(id)!)).map(inPoints).filter((l) => l.length > 1);
        const { minX, minY, maxX, maxY } = bboxOf(outline);
        const look = shown.look && (shown.look.why === "guessed" ? "partly guessed from the other sizes" : "may be cut short");
        const size = plan.sizes[shown.outline.size]?.name;
        return [{
          box: boxOf(outline),
          size: size && plan.sizes.length > 1 ? `size ${size.replace(/^size\s+/i, "")}` : "",
          unsure: !!shown.look || unclosed.length > 0,
          note: [look, unclosed.length > 0 && `${unclosed.length} sizes couldn't be drawn`].filter(Boolean).join("; "),
          outline: "",
          lines: old.filter((l) => l.some((p) => p.x >= minX - 72 && p.x <= maxX + 72 && p.y >= minY - 72 && p.y <= maxY + 72)).map((points) => drawn({ points, closed: false })).join(""),
          items: [
            { key: "outline", ends: measured(outline), d: drawn({ points: outline, closed: true }) },
            ...shown.darts.map(({ path }, i) => ({ key: `dart ${i + 1}`, ends: measured(inPoints(path)), d: drawn({ points: inPoints(path), closed: false }) })),
          ],
        }];
      }),
    );
    scope.project.remove();
    writeReview("clean-up", file, { pieces: [], kinds: { "clean-up": pieces } });
    recordCounts("review-clean-up", file, { same: { "pieces cleaned up": pieces.length, "pieces to look at": pieces.filter((p) => p.unsure).length } });
    expect(true).toBe(true);
  }, 300000);
});
