// What `npm run review` can ask about: each checker's words, how its answers work, and which review eval finds what it shows.
//
// `type` is how a question is answered:
//   "marks": things found on a piece, each right, in the wrong shape (where `shape` is set) or not one at all, and places one was missed
//   "whole": the whole picture is right or it isn't, with places to look at
//   "list":  the same for each line of a list
// `missed` is how a place someone clicked for a missed one is matched to one found later: near its "point", near its "line", or "inside" it.
// `wrongHint` says how to mark a whole picture wrong, where it needs more than where to click.
// `look` goes up by one when what's shown is drawn in a clearer way, so those who weren't sure are asked once more. Without one, it's 1.
// `together` is how many pieces are shown at once. `tolerance` is how far apart two places are still the same, in inches.
export const KINDS = [
  {
    id: "stitching", name: "Stitching", about: "Whether the pages are in the right places", source: "stitch", type: "whole", together: 1, tolerance: 0.1,
    ask: "Are the pages in the right places?", asks: "Are the pages in the right places?",
  },
  {
    id: "pieces", name: "Pieces", about: "Whether every piece was found, and only pieces", source: "pieces", type: "marks", shape: true, missed: "inside", look: 2, together: 1, tolerance: 0.5,
    noun: "piece", ask: "Are these all the pieces?", asks: "Are these all the pieces?", none: "No pieces found. Is that right?", missedHint: "Click the middle of one that was missed.",
  },
  {
    id: "sizes", name: "Sizes", about: "Whether each size has its own outline", source: "pieces", type: "whole", together: 4, tolerance: 0.1,
    ask: "Does each size have the right outline?", asks: "Does each size have the right outline on these pieces?",
    wrongHint: "Click anywhere on a piece that's wrong: one click is enough. A size that's drawn on the pattern but has no coloured outline counts as wrong.",
  },
  {
    id: "darts", name: "Darts", about: "Whether every dart was found, in the right shape", source: "pieces", type: "marks", shape: true, missed: "point", together: 1, noneTogether: 6, tolerance: 0.5,
    noun: "dart", ask: "Are these all the darts on this piece?", none: "No darts found here. Is that right?", missedHint: "Click the point of one that was missed. Each end of a fish-eye dart counts as one.",
  },
  {
    id: "notches", name: "Notches", about: "Whether every notch was found", source: "pieces", type: "marks", missed: "point", together: 2, noneTogether: 6, tolerance: 0.25,
    noun: "notch", ask: "Are these all the notches on this piece?", asks: "Are these all the notches on these pieces?", none: "No notches found here. Is that right?", missedHint: "Click one that was missed.",
  },
  {
    id: "grain", name: "Grainlines and folds", about: "Whether the right line was taken for the grainline or fold", source: "pieces", type: "marks", missed: "line", together: 6, tolerance: 0.5,
    noun: "grainline or fold", ask: "Is this the grainline or fold?", asks: "Are these the grainlines and folds?", none: "No grainline or fold found here. Is that right?", missedHint: "Click one that was missed.",
  },
  {
    id: "cut-lines", name: "Lines to cut on", about: "Lines offered to cut on in place of the outline, like a shorter hem or a lower neckline", source: "pieces", type: "marks", missed: "line", together: 1, noneTogether: 6, tolerance: 0.5,
    noun: "line to cut on", ask: "Could you cut on each of these lines?", none: "No other lines to cut on found here. Is that right?", missedHint: "Click one that was missed.",
  },
  {
    id: "clean-up", name: "Clean up", about: "Whether the new outlines follow the old lines", source: "clean-up", type: "whole", together: 4, tolerance: 0.1,
    ask: "Does the new outline follow the old lines?", asks: "Do the new outlines follow the old lines?",
  },
  {
    id: "new-sizes", name: "New sizes", about: "Whether a size larger and a size smaller look right", source: "pieces", type: "whole", together: 1, tolerance: 0.1,
    ask: "Do the new sizes look right?", asks: "Do the new sizes look right?",
  },
  {
    id: "notes", name: "Cutting notes", about: "Whether notes like “Cut 2 on fold” were read right", source: "notes", type: "list", together: 8, tolerance: 0,
    ask: "Were these notes read right?", asks: "Were these notes read right?",
  },
];

/** The evals that find what's shown: each one's test, what turns it on, how many parts it's run in, and the files it depends on. */
export const SOURCES = {
  pieces: { test: "src/lib/pattern-geometry/review-pieces.test.ts", on: "REVIEW_PIECES", part: "REVIEW_PART", parts: 3, files: /\.svg$/i, code: ["src/lib/pattern-geometry", "src/views/edit/engine"] },
  "clean-up": { test: "src/views/edit/engine/review-clean-up.test.ts", on: "REVIEW_CLEAN_UP", part: "REVIEW_PART", parts: 6, files: /\.svg$/i, code: ["src/lib/pattern-geometry", "src/views/edit/engine"] },
  stitch: { test: "src/lib/review-stitch.test.ts", on: "REVIEW_STITCH", part: "REVIEW_PART", parts: 3, files: /\.pdf$/i, code: ["src/lib"] },
  notes: { test: "src/lib/pattern-geometry/review-notes.test.ts", on: "REVIEW_NOTES", files: /\.svg$/i, code: ["src/lib/pattern-geometry"] },
};
