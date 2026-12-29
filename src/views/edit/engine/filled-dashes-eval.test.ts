import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { recordCounts } from "@/lib/pattern-geometry/corpus-counts";
import { betweenFiles } from "@/lib/pattern-geometry/corpus-strokes";
import { distanceToLines } from "@/lib/pattern-geometry/near-lines";
import { samplePolyline } from "@/lib/pattern-geometry/polygon";
import { flatPoints } from "./clean-outline";
import { planCleanUp } from "./clean-up";
import { cleanUpOutlines } from "./clean-up.testing";
import { filledLinesIn } from "./filled-dashes";
import { drawDashesAsFilled } from "./filled-dashes.testing";
import { sizeLayers } from "./grade-size";
import { openCorpusSvg } from "./corpus-open.testing";
import { settings } from "./state";

/**
 * Cleaning up patterns whose dashes are drawn as filled shapes: part of `npm run outline-eval`. No pattern in the corpus is
 * drawn like that, so the dashed lines of real ones are turned into shapes, and both are cleaned up. The real one says how
 * many outlines there should be, and where. It also says how many such lines are found in the patterns as they are, where
 * there should be next to none that are taken for sizes.
 *
 * Without layers, sizes are numbered as they're found, so an outline is looked for in every size.
 *
 * `OUTLINE_ONLY=cedar` runs only the files with that in their name (or any of several, with commas between), and
 * `OUTLINE_PART=1/4` a quarter of them.
 */
const CORPUS = "corpus";
const ONLY = process.env.OUTLINE_ONLY?.toLowerCase().split(",");
const [PART, PARTS] = (process.env.OUTLINE_PART ?? "1/1").split("/").map(Number);
const files = () => fs.readdirSync(CORPUS).filter((f) => /\.svg$/i.test(f) && (!ONLY || ONLY.some((o) => f.toLowerCase().includes(o)))).sort().filter((_, i) => i % PARTS === PART - 1);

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
  it.each(process.env.OUTLINE_EVAL ? files() : [])("%s", async (file) => {
    await betweenFiles();
    const counts = { more: {} as Record<string, number>, less: {} as Record<string, number> };
    const report: string[] = [file];
    const found = openCorpusSvg(file).project.layers.flatMap((l) => filledLinesIn(l));
    report.push(`as it is: ${found.length} lines found drawn as filled shapes${found.length ? `, with ${found.reduce((n, l) => n + l.shapes.length, 0)} shapes` : ""}`);
    counts.less["lines wrongly taken for filled dashes"] = found.length;
    for (const flat of [false, true]) {
      await betweenFiles();
      const [real, filled] = [false, true].map((asShapes) => {
        const scope = openCorpusSvg(file);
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
      const how = flat ? "without layers" : "with layers";
      counts.more[`outlines the same, ${how}`] = nearest.filter((d) => d <= 2).length;
      counts.less[`outlines not there, ${how}`] = nearest.filter((d) => d >= 24).length;
      counts.less[`outlines not closed, ${how}`] = filled.unclosed;
      report.push(`${flat ? "without layers" : "with its layers"}: ${filled.shapes} shapes; ${real.lines.length} outlines of ${real.sizes} sizes from real dashes -> ${filled.lines.length} of ${filled.sizes} from shapes, not closed ${real.unclosed} -> ${filled.unclosed}; ${nearest.filter((d) => d <= 2).length} the same, ${nearest.filter((d) => d > 2 && d < 24).length} a little off, ${nearest.filter((d) => d >= 24).length} not there; ${Math.round(real.took)} -> ${Math.round(filled.took)} ms`);
    }
    recordCounts("filled", file, counts);
    console.log(report.join("\n  "));
    expect(report.length).toBeGreaterThan(1);
  }, 600000);
});
