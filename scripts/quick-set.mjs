// The patterns `npm run corpus-check -- --quick` runs, and the folder it runs them in: see quick-setup.mjs.
//
// Between them the SVGs have each kind of file, way of drawing sizes, and feature. Every PDF is run, as they're quick.
import fs from "node:fs";
import path from "node:path";

export const QUICK = [
  "02CedarPantssz00-16-PrintAtHome.svg", // size layers, darts in open lines, notches
  "A0-layout-Copy-Shop-printing-Maxi-Dress-yvgy5l.svg", // no size layers, many darts, grainlines
  "A4-Pattern_PeppermintxPaper-Theory_Pocket-Skirt.svg", // size layers, sensitive to how sizes are put together
  "Color-Block-Set-Projector.svg", // size layers, no dashed lines
  "Craft-Studio-Tee-Print-at-Home.svg", // size layers, folds
  "Lobelia Skirt A4.svg", // size layers and styles
  "M8503H5.svg", // big-company pattern with no size layers, many lines to cut on
  "S9884-graded.svg", // saved by the app, darts in an outline
  "TheRothwellTop_FullBust_A0_22-34.svg", // darts of two lines
  "TheRothwellTop_SmallBust_A4_0-20.svg", // no size layers, sensitive to which outlines are sizes
  "V2176H5_a0_download1.svg", // Vogue with size layers
  "catalina-a1-fr-pdf.svg", // cut styles, darts
  "isa-shirts.svg", // no size layers, sensitive to which lines are kept as shared edges
  "kilkee-a1-fr-pdf.svg", // cut styles, darts of two lines
  "raine-emery.svg", // notches and lines to cut on
  "up1014-a4-letter.svg", // size layers, darts in an outline
];

/**
 * Makes a folder whose corpus/ has only the quick set's SVGs, linked to the real ones, with everything else in the corpus. An
 * eval run from there sees just those. What the review evals write goes there too, so it doesn't replace what the page shows.
 */
export function makeQuickView(corpus, folder) {
  const view = path.join(folder, "view");
  fs.mkdirSync(path.join(view, "corpus"), { recursive: true });
  for (const name of fs.readdirSync(corpus)) {
    if (/\.svg$/i.test(name) && !QUICK.includes(name)) continue;
    fs.symlinkSync(path.join(corpus, name), path.join(view, "corpus", name));
  }
  return view;
}

/** Makes `view` a folder whose corpus/ is the unseen patterns, for `npm run review -- --unseen`. What the review evals write goes in it too. */
export function makeUnseenView(unseen, view) {
  const link = path.join(view, "corpus");
  fs.mkdirSync(view, { recursive: true });
  fs.rmSync(link, { force: true });
  fs.symlinkSync(fs.realpathSync(unseen), link);
  return view;
}

/** The baseline with only the patterns that were run. */
export const baselineFor = (baseline, patterns) =>
  Object.fromEntries(Object.entries(baseline).map(([name, files]) => [name, Object.fromEntries(Object.entries(files).filter(([file]) => patterns.includes(file)))]));
