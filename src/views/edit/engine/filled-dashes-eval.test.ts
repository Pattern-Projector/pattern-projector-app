import { describe, it, expect } from "vitest";
import fs from "node:fs";
import paper from "paper";
import { inlineStyles } from "@/worker/svg-processor";
import { distanceToLines } from "@/lib/pattern-geometry/near-lines";
import { samplePolyline } from "@/lib/pattern-geometry/polygon";
import { flatPoints } from "./clean-outline";
import { planCleanUp } from "./clean-up";
import { cleanUpOutlines } from "./clean-up.testing";
import { filledLinesIn } from "./filled-dashes";
import { drawDashesAsFilled } from "./filled-dashes.testing";
import { sizeLayers } from "./grade-size";
import { normalizeImportedStrokes, prepareSvgForPaperImport, scaleImportedSvg, unpackImportedSvgLayers } from "./io";
import { defaultSettings, setPaperScope, settings } from "./state";

/**
 * Cleaning up patterns whose dashes are drawn as filled shapes: part of `npm run outline-eval`. No pattern in the corpus is
 * drawn like that, so the dashed lines of real ones are turned into shapes, and both are cleaned up. The real one says how
 * many outlines there should be, and where. It also says how many such lines are found in the patterns as they are, where
 * there should be next to none that are taken for sizes.
 *
 * Without layers, sizes are numbered as they're found, so an outline is looked for in every size.
 *
 * `OUTLINE_ONLY=cedar` runs only the files with that in their name (or any of several, with commas between).
 */
const CORPUS = "corpus";
const ONLY = process.env.OUTLINE_ONLY?.toLowerCase().split(",");
const files = () => fs.readdirSync(CORPUS).filter((f) => /\.svg$/i.test(f) && (!ONLY || ONLY.some((o) => f.toLowerCase().includes(o)))).sort();

function open(file: string): paper.PaperScope {
  Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)));
  const scope = new paper.PaperScope();
  scope.setup(new paper.Size(1000, 1000));
  setPaperScope(scope);
  const { svg, wPx, hPx, viewBoxStr, layers } = prepareSvgForPaperImport(fs.readFileSync(`${CORPUS}/${file}`, "utf8"), [], { cleanUp: true });
  settings.patternLayers = layers;
  const item = scope.project.importSVG(new DOMParser().parseFromString(inlineStyles(svg), "image/svg+xml").documentElement as unknown as SVGElement, { expandShapes: false });
  scaleImportedSvg(item, scope, { wPx, hPx, viewBoxStr });
  normalizeImportedStrokes(item, scope);
  unpackImportedSvgLayers(item, file);
  return scope;
}

/** The new lines of a clean-up, by size. */
function cleaned(scope: paper.PaperScope) {
  const t0 = performance.now();
  const plan = planCleanUp();
  const { cleaned: done, unclosed } = cleanUpOutlines(plan);
  const names = new Map(settings.patternLayers!.map((l) => [l.id, l.name]));
  const lines = (scope.project.getItems({ match: (i: paper.Item) => !!i.data?.cleanedUp && (i as paper.Path).closed }) as paper.Path[]).map((l) => ({ size: names.get(l.data.layer) ?? "", points: flatPoints(l), area: Math.abs(l.area) }));
  return { lines, took: performance.now() - t0, sizes: sizeLayers().length, pieces: done.length, unclosed: unclosed.reduce((n, u) => n + u.sizes.length, 0) };
}

/** How far one outline is from another at its worst place, up to an inch. */
const strayFrom = (a: { points: { x: number; y: number }[] }, b: typeof a) => Math.max(...samplePolyline(a.points, 200).map(distanceToLines([b.points], 96)));

describe.runIf(process.env.OUTLINE_EVAL)("cleaning up dashes drawn as filled shapes, on the pattern corpus", () => {
  it.each(process.env.OUTLINE_EVAL ? files() : [])("%s", (file) => {
    const report: string[] = [file];
    const found = open(file).project.layers.flatMap((l) => filledLinesIn(l));
    report.push(`as it is: ${found.length} lines found drawn as filled shapes${found.length ? `, with ${found.reduce((n, l) => n + l.shapes.length, 0)} shapes` : ""}`);
    for (const flat of [false, true]) {
      const [real, filled] = [false, true].map((asShapes) => {
        const scope = open(file);
        if (flat) {
          settings.patternLayers = [];
          for (const i of scope.project.getItems({ match: (i: paper.Item) => !!i.data?.layer })) delete i.data.layer;
        }
        const shapes = asShapes ? drawDashesAsFilled(scope) : 0;
        const done = { ...cleaned(scope), shapes };
        // Several big patterns at once are more than there's memory for.
        scope.project.remove();
        return done;
      });
      if (filled.shapes === 0) break;
      const nearest = filled.lines.map((line) => real.lines.filter((r) => (flat || r.size === line.size) && Math.abs(r.area - line.area) < 0.1 * r.area).map((r) => Math.max(strayFrom(line, r), strayFrom(r, line))).sort((a, b) => a - b)[0] ?? Infinity);
      report.push(`${flat ? "without layers" : "with its layers"}: ${filled.shapes} shapes; ${real.lines.length} outlines of ${real.sizes} sizes from real dashes -> ${filled.lines.length} of ${filled.sizes} from shapes, not closed ${real.unclosed} -> ${filled.unclosed}; ${nearest.filter((d) => d <= 2).length} the same, ${nearest.filter((d) => d > 2 && d < 24).length} a little off, ${nearest.filter((d) => d >= 24).length} not there; ${Math.round(real.took)} -> ${Math.round(filled.took)} ms`);
    }
    console.log(report.join("\n  "));
    expect(report.length).toBeGreaterThan(1);
  }, 600000);
});
