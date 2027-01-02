import { Blob as NodeBlob } from "node:buffer";
import { describe, it, expect, vi } from "vitest";
import { recordCounts } from "@/lib/pattern-geometry/corpus-counts";
import { betweenFiles, readStrokes, stitchedPdf } from "@/lib/pattern-geometry/corpus-strokes";
import { bboxOf } from "@/lib/pattern-geometry/polygon";
import { drawn, reviewFiles, writeReview } from "@/lib/pattern-geometry/review-pictures";

/**
 * How auto stitch puts each PDF's pages together, for Courtney to say if it's right: `npm run review` runs this and shows them.
 * Only PDFs with several pages, that it has a guess for. `REVIEW_PART=1/3` does a third of them.
 */
/** Lines smaller than this both ways, in points, are left out of the picture: they're letters, mostly. */
const LEAST_LINE = 6;

describe.runIf(process.env.REVIEW_STITCH)("stitched pages, for review", () => {
  it("writes how the pages go together", async () => {
    // Pictures in a PDF are packed with a Blob's stream, which jsdom's doesn't have.
    vi.stubGlobal("Blob", NodeBlob);
    const files = reviewFiles("stitch", /\.pdf$/i);
    for (const file of files) {
      await betweenFiles();
      const stitched = await stitchedPdf(`corpus/${file}`).catch((e) => void console.log(`${file} can't be drawn: ${e}`));
      const { guess, pages, pageCount } = stitched ?? { guess: null, pages: [], pageCount: 0 };
      if (!guess || pages.length < 2) {
        writeReview("stitch", file, { pieces: [], kinds: {} });
        recordCounts("review-stitch", file, { same: { "pages placed": 0 } });
        continue;
      }
      const lines = readStrokes(pages).strokes.flatMap((s) => s.polylines).filter(({ points }) => {
        const { minX, minY, maxX, maxY } = bboxOf(points);
        return Math.max(maxX - minX, maxY - minY) >= LEAST_LINE;
      });
      const left = pages.map((p) => p.number + 1);
      const out = Array.from({ length: pageCount }, (_, i) => i + 1).filter((n) => !left.includes(n));
      writeReview("stitch", file, {
        pieces: [],
        kinds: {
          stitching: [{
            box: [0, 0, Math.max(...pages.map((p) => p.x + p.width)), Math.max(...pages.map((p) => p.y + p.height))],
            lines: lines.map(drawn).join(""),
            unsure: guess.confidence < 0.8,
            note: `${pages.length} of ${pageCount} pages${out.length > 0 ? `, without ${out.length > 12 ? `${out.length} of them` : out.join(", ")}` : ""}`,
            items: pages.map((p) => ({ key: `${p.number + 1}`, ends: [p.x, p.y].map(Math.round), d: `M${p.x} ${p.y}h${p.width}v${p.height}h${-p.width}Z` })),
          }],
        },
      });
      recordCounts("review-stitch", file, { same: { "pages placed": pages.length } });
    }
    expect(files.length).toBeGreaterThan(0);
  }, 900000);
});
