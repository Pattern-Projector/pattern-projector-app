import { describe, it, expect } from "vitest";
import fs from "node:fs";
import paper from "paper";
import { inlineStyles } from "@/worker/svg-processor";
import { missedBetween } from "@/lib/pattern-geometry/missed-sizes";
import { distanceToLines } from "@/lib/pattern-geometry/near-lines";
import type { SizedPiece } from "@/lib/pattern-geometry/size-outlines";
import { guessSizes } from "@/lib/pattern-geometry/sizes";
import { missedForSize } from "./grade-size";
import { normalizeImportedStrokes, prepareSvgForPaperImport, scaleImportedSvg, unpackImportedSvgLayers } from "./io";
import { piecesFound, searchForOutlines, styleSizeOrder } from "./size-order";
import { isSizeLine, outlinesToClean, sizeOrderPieceOf, sizeStyles, ownStyleKeyOf, type SizeToClean } from "./size-outlines";
import { defaultSettings, setPaperScope, settings } from "./state";

/**
 * Finding a pattern's sizes without its layers, on the pattern corpus: `npm run flat-size-eval`. The patterns aren't in the
 * repo, so this only runs when asked. It opens each SVG in corpus/ that has a layer for each size, takes the layers off,
 * and finds the sizes by line style: by themselves, and with the style each size is mostly drawn in picked by hand. The
 * layers say which sizes were found, whether they're in order, and how far their outlines are from the real ones.
 *
 * It also checks what's said about sizes that were missed (missed-sizes.ts), and whether a new size at each end is made or
 * refused for it. With the layers on, nothing is missed, so none should be refused.
 *
 * `FLAT_ONLY=core npm run flat-size-eval` runs only the files with that in their name (or any of several, with commas between).
 */
const CORPUS = "corpus";
const ONLY = process.env.FLAT_ONLY?.toLowerCase().split(",");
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

/** Each layer's pieces in some sizes, and how many of the gaps between a piece's sizes have a missed size in them. */
function piecesIn(scope: paper.PaperScope, sizes: readonly SizeToClean[]) {
  return scope.project.layers.filter((l) => l.bounds.area > 0).flatMap((layer) => {
    const { search } = outlinesToClean(layer, sizes);
    return piecesFound(search, searchForOutlines([search])[0].outlines).map((piece) => ({ piece, search }));
  });
}
type Found = ReturnType<typeof piecesIn>;

/** For each gap between two sizes of a piece: whether a size is said to be missed there, and whether one really is. */
function gaps(found: Found, placeOf: (size: number) => number) {
  return found.flatMap(({ piece, search }) => {
    const outlines = [...piece.outlines].sort((a, b) => a.loop.area - b.loop.area);
    return outlines.slice(1).map((o, i) => ({ said: missedBetween([outlines[i], o], search.strokes, search.keys).length > 0, really: Math.abs(placeOf(o.size) - placeOf(outlines[i].size)) !== 1 }));
  });
}

/** How far a piece's outline is, at the worst place, from the nearest real one of its size. */
function strayFrom(real: readonly SizedPiece[], size: number, points: readonly { x: number; y: number }[]): number {
  const outlines = real.flatMap((p) => p.outlines.filter((o) => o.size === size));
  return Math.min(96, ...outlines.map((o) => {
    const off = distanceToLines([[...o.loop.points, o.loop.points[0]]], 96);
    return Math.max(...points.map(off));
  }));
}

function analyse(file: string): string[] {
  const t0 = Date.now();
  const scope = open(file);
  const named = guessSizes(settings.patternLayers ?? []);
  if (named.length < 2) return [];
  const names = named.map((s) => s.name);
  const real = piecesIn(scope, named.map((s) => ({ name: s.name, layer: s.id })));
  // Which size each line was really of, to say whose lines a size is refused for.
  const sizeOfLine = new Map(scope.project.getItems({ match: isSizeLine }).map((i) => [i, named.find((s) => s.id === i.data?.layer)?.name ?? "no size"]));
  const refused = () =>
    ([-1, 1] as const)
      .map((dir) => {
        const lines = missedForSize({ dir, name: "" });
        return lines.length > 0 ? `refused (${[...new Set(lines.map((l) => sizeOfLine.get(l)))].join(", ")})` : "made";
      })
      .join(" and ");
  const refusedLayered = refused();
  const falseAlarms = gaps(real, (size) => size).filter((g) => g.said).length;

  // The layers come off, and which size each style mostly draws is kept as the answer.
  const lines = scope.project.getItems({ match: (i: paper.Item) => isSizeLine(i) && i.parent?.className !== "CompoundPath" });
  const sizeWas = new Map(lines.map((i) => [i, named.findIndex((s) => s.id === i.data?.layer)]));
  for (const item of scope.project.getItems({ match: (i: paper.Item) => !!i.data?.layer })) item.data = { ...item.data, layer: undefined };
  settings.patternLayers = [];
  const drawn = new Map<string, number[]>();
  const styleOf = sizeStyles();
  // The sizes each style draws in lines that aren't corner pieces, to check those against.
  const sizesDrawn = new Map<string, Set<number>>();
  for (const item of lines) {
    const size = sizeWas.get(item)!;
    const style = styleOf(item)!;
    const lengths = drawn.get(style) ?? named.map(() => 0);
    if (size >= 0) lengths[size] += (item as paper.Path).length ?? 0;
    drawn.set(style, lengths);
    if (style === ownStyleKeyOf(item)) sizesDrawn.set(style, (sizesDrawn.get(style) ?? new Set()).add(size));
  }
  const corners = lines.filter((i) => styleOf(i) !== ownStyleKeyOf(i));
  // One in a style two sizes share is right for either, and one that was on no size's layer (a sample in the size key) isn't counted.
  const wrong = corners.filter((i) => sizeWas.get(i)! >= 0 && !sizesDrawn.get(styleOf(i)!)?.has(sizeWas.get(i)!));
  const sizeOf = (style: string) => {
    const lengths = drawn.get(style)!;
    return Math.max(...lengths) > 0 ? lengths.indexOf(Math.max(...lengths)) : -1;
  };
  const picks = [...new Set(names.map((_, size) => [...drawn].sort((a, b) => b[1][size] - a[1][size])[0][0]))];

  const pieces = scope.project.layers.filter((l) => l.bounds.area > 0).map(sizeOrderPieceOf);
  const refusedWith = (picked: string[]) => {
    settings.styleSizes = picked;
    const said = refused();
    settings.styleSizes = null;
    return said;
  };
  const report = [`${file}: ${names.length} sizes; ${corners.length} corner pieces matched, ${wrong.length} to the wrong size`];
  for (const [how, picked] of [["found", []], [`picked ${picks.length}`, picks]] as const) {
    const styles = styleSizeOrder({ pieces, picked: [...picked] });
    const sizes = styles.map(sizeOf);
    const inOrder = sizes.every((s, i) => i === 0 || s > sizes[i - 1]);
    const found = styles.length >= 2 ? piecesIn(scope, styles.map((style) => ({ name: style, style }))) : [];
    const stray = found.flatMap(({ piece }) => piece.outlines.map((o) => strayFrom(real.map((r) => r.piece), sizes[o.size], o.loop.points)));
    const off = found.flatMap(({ piece }) => piece.outlines.map((o) => o.size)).filter((_, i) => stray[i] > 3).map((s) => names[sizes[s]] ?? "not a size");
    const said = gaps(found, (size) => sizes[size]);
    report.push(
      `  ${how}: ${new Set(sizes.filter((s) => s >= 0)).size} [${sizes.map((s) => names[s] ?? "not a size").join(", ")}]${inOrder ? "" : ", out of order"}; ${stray.filter((s) => s <= 3).length} of ${stray.length} outlines right${off.length ? ` (not ${[...new Set(off)].map((n) => `${n} ×${off.filter((o) => o === n).length}`).join(", ")})` : ""}`,
      `    gaps with a size missed: ${said.filter((g) => g.really && g.said).length} said of ${said.filter((g) => g.really).length}, and ${said.filter((g) => !g.really && g.said).length} wrongly of ${said.filter((g) => !g.really).length}`,
      `    a smaller and a larger size: ${refusedWith([...picked])}`,
    );
  }
  report.push(`  with its layers: ${falseAlarms} gaps wrongly said to have a size missed; a smaller and a larger size: ${refusedLayered} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  return report;
}

describe.runIf(process.env.FLAT_SIZE_EVAL)("sizes found without layers", () => {
  it.each(files())("%s", (file) => {
    const report = analyse(file);
    if (report.length) console.log(report.join("\n"));
    expect(true).toBe(true);
  }, 300_000);
});
