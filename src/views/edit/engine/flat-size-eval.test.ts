import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { missedBetween } from "@/lib/pattern-geometry/missed-sizes";
import { recordCounts } from "@/lib/pattern-geometry/corpus-counts";
import { betweenFiles } from "@/lib/pattern-geometry/corpus-strokes";
import { distanceToLines } from "@/lib/pattern-geometry/near-lines";
import type { SizedPiece } from "@/lib/pattern-geometry/size-outlines";
import { guessSizes } from "@/lib/pattern-geometry/sizes";
import { missedForSize } from "./grade-size";
import { piecesFound, searchForOutlines, styleSizeOrder } from "./size-order";
import { isSizeLine, outlinesToClean, sizeOrderPieceOf, sizeStyles, type SizeToClean } from "./size-outlines";
import { openCorpusSvg } from "./corpus-open.testing";
import { settings } from "./state";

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
 * `FLAT_PART=1/4` runs a quarter of them: all of them at once don't fit in memory.
 */
const CORPUS = "corpus";
const ONLY = process.env.FLAT_ONLY?.toLowerCase().split(",");
const [PART, PARTS] = (process.env.FLAT_PART ?? "1/1").split("/").map(Number);
/** None unless asked for: the list is read even when the tests are skipped, and the folder may not be there. */
const files = () => !process.env.FLAT_SIZE_EVAL ? [] : fs.readdirSync(CORPUS).filter((f) => /\.svg$/i.test(f) && (!ONLY || ONLY.some((o) => f.toLowerCase().includes(o)))).sort().filter((_, i) => i % PARTS === PART - 1);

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
    const missed = new Set(missedBetween(outlines, search.strokes, search.keys));
    return outlines.slice(1).map((o, i) => ({ said: missedBetween([outlines[i], o], search.strokes, search.keys).some((id) => missed.has(id)), really: Math.abs(placeOf(o.size) - placeOf(outlines[i].size)) !== 1 }));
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

/** A size has more than this drawn in a style, in pattern units, for it to count as the size's. */
const OF_ANY_LENGTH = 2000;

function analyse(file: string): string[] {
  const t0 = Date.now();
  const scope = openCorpusSvg(file);
  const named = guessSizes(settings.patternLayers ?? []);
  if (named.length < 2) {
    recordCounts("flat", file, { more: { "size layers": named.length } });
    return [];
  }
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
  for (const item of lines) {
    const size = sizeWas.get(item)!;
    const style = styleOf(item)!;
    const lengths = drawn.get(style) ?? named.map(() => 0);
    if (size >= 0) lengths[size] += (item as paper.Path).length ?? 0;
    drawn.set(style, lengths);
  }
  // How many of the sizes' lines are in a style that's mostly another's, and which sizes are in more than one.
  const inSize = lines.filter((i) => sizeWas.get(i)! >= 0 && styleOf(i) !== null);
  const mostly = (style: string) => drawn.get(style)!.indexOf(Math.max(...drawn.get(style)!));
  const astray = inSize.filter((i) => mostly(styleOf(i)!) !== sizeWas.get(i));
  const mixed = [...drawn].flatMap(([style, lengths]) => (style.includes(":dashed") && lengths.filter((n) => n > OF_ANY_LENGTH).length > 1 ? [lengths.flatMap((n, i) => (n > OF_ANY_LENGTH ? [names[i]] : [])).join("+")] : []));
  const twice = names.filter((_, size) => [...drawn].filter(([, lengths]) => lengths[size] > OF_ANY_LENGTH && mostly([...drawn].find(([, l]) => l === lengths)![0]) === size).length > 1);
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
  const report = [`${file}: ${names.length} sizes; ${astray.length} of ${inSize.length} lines in another's style; sharing one: ${mixed.join(", ") || "none"}; in two: ${twice.join(", ") || "none"}`];
  const counts = { more: { "size layers": named.length } as Record<string, number>, less: { "gaps wrongly said to have a size missed, with layers": falseAlarms } as Record<string, number> };
  for (const [how, picked] of [["found", []], [`picked ${picks.length}`, picks]] as const) {
    const styles = styleSizeOrder({ pieces, picked: [...picked] });
    const sizes = styles.map(sizeOf);
    const inOrder = sizes.every((s, i) => i === 0 || s > sizes[i - 1]);
    const found = styles.length >= 2 ? piecesIn(scope, styles.map((style) => ({ name: style, style }))) : [];
    const stray = found.flatMap(({ piece }) => piece.outlines.map((o) => strayFrom(real.map((r) => r.piece), sizes[o.size], o.loop.points)));
    const off = found.flatMap(({ piece }) => piece.outlines.map((o) => o.size)).filter((_, i) => stray[i] > 3).map((s) => names[sizes[s]] ?? "not a size");
    const said = gaps(found, (size) => sizes[size]);
    const when = picked.length > 0 ? "picked by hand" : "found";
    counts.more[`sizes, ${when}`] = new Set(sizes.filter((s) => s >= 0)).size;
    counts.more[`outlines right, ${when}`] = stray.filter((s) => s <= 3).length;
    counts.more[`missed sizes noticed, ${when}`] = said.filter((g) => g.really && g.said).length;
    counts.less[`outlines wrong, ${when}`] = stray.filter((s) => s > 3).length;
    counts.less[`times out of order, ${when}`] = inOrder ? 0 : 1;
    counts.less[`gaps wrongly said to have a size missed, ${when}`] = said.filter((g) => !g.really && g.said).length;
    report.push(
      `  ${how}: ${new Set(sizes.filter((s) => s >= 0)).size} [${sizes.map((s) => names[s] ?? "not a size").join(", ")}]${inOrder ? "" : ", out of order"}; ${stray.filter((s) => s <= 3).length} of ${stray.length} outlines right${off.length ? ` (not ${[...new Set(off)].map((n) => `${n} ×${off.filter((o) => o === n).length}`).join(", ")})` : ""}`,
      `    gaps with a size missed: ${said.filter((g) => g.really && g.said).length} said of ${said.filter((g) => g.really).length}, and ${said.filter((g) => !g.really && g.said).length} wrongly of ${said.filter((g) => !g.really).length}`,
      `    a smaller and a larger size: ${refusedWith([...picked])}`,
    );
  }
  recordCounts("flat", file, counts);
  report.push(`  with its layers: ${falseAlarms} gaps wrongly said to have a size missed; a smaller and a larger size: ${refusedLayered} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  return report;
}

describe.runIf(process.env.FLAT_SIZE_EVAL)("sizes found without layers", () => {
  it.each(files())("%s", async (file) => {
    await betweenFiles();
    const report = analyse(file);
    if (report.length) console.log(report.join("\n"));
    expect(true).toBe(true);
  }, 300_000);
});
