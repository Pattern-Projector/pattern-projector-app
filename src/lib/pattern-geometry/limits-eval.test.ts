import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it, expect, vi } from "vitest";
import type { PageOutline, StitchGuess } from "@/lib/auto-stitch";
import { getPageNumbers } from "@/lib/pagination";
import type { readStrokes } from "./corpus-strokes";
import type { ReviewPiece } from "./review-pictures";
import type { Point2D } from "./types";

/**
 * What changes on the pattern corpus when one of the app's fixed limits is moved: scripts/limit-check.mjs runs this, with
 * scripts/vitest.limits.config.mjs, whose plugin lets a limit have another value (scripts/limits.mjs). A pattern is read once.
 * Then the finders are loaded again for each move, and what they find is compared with what they find with nothing moved.
 *
 * LIMITS_EVAL is a file saying what to do: { finder, file, runs: [{ id, by, value }], out, seconds, outlines }. A line is added
 * to `out` for each run: { file, finder, id, by, reads, changed, judged }, or just `skipped` where the limit isn't used at all.
 * With `whole` instead of runs, everything found is saved to that file, for two versions of the code to be compared.
 */
interface Run {
  id: string;
  by: number | string;
  value: number;
}
interface Task {
  finder: "review" | "extras" | "clean-up" | "exact" | "stitch";
  file: string;
  runs: Run[];
  whole?: string;
  out: string;
  /** Stops after this long, for the next run to go on from. */
  seconds: number;
  /** Where what auto stitch needs from each PDF is kept, as reading them is slow. */
  outlines: string;
}
/** What a finder found: as the review keeps it. */
interface Found {
  pieces: { box: number[] }[];
  kinds: Record<string, ReviewPiece[]>;
}
interface Compare {
  compareFound: (before: Found["kinds"], now: Found["kinds"]) => Record<string, Record<string, number>>;
  judge: (answers: unknown, file: string, before: Found, now: Found) => Record<string, unknown>;
  answered: (answers: unknown, file: string, found: Found) => Record<string, unknown>;
}
type Read = ReturnType<typeof readStrokes>;

const CORPUS = "corpus";
/** A finder that finds something every time is right to be compared: a marked limit is counted each time it's used. */
const hooks = globalThis as unknown as {
  limitValue?: (id: string, value: number) => unknown;
  limitStrokes?: (file: string) => Read;
  limitFound?: Found;
};

/** The app's modules, loaded again with a limit's value changed. */
async function withLimit<T>(run: Run | null, find: () => Promise<T>): Promise<T> {
  vi.resetModules();
  let met = false;
  hooks.limitValue = (id, value) => {
    if (id !== run?.id) return value;
    met = true;
    return run.value;
  };
  const found = await find();
  // One that isn't loaded can't have been moved.
  if (run && !met) throw new Error(`${run.id} was never loaded`);
  return found;
}

/** How many times each limit is used, in one run. Each is a thing that counts when it's made a number of. */
async function usesOf<T>(find: () => Promise<T>): Promise<{ uses: Map<string, number>; found: T }> {
  vi.resetModules();
  const uses = new Map<string, number>();
  hooks.limitValue = (id, value) => {
    uses.set(id, uses.get(id) ?? 0);
    return { valueOf: () => (uses.set(id, uses.get(id)! + 1), value) };
  };
  return { found: await find(), uses };
}

const textOf = (file: string) => fs.readFileSync(`${CORPUS}/${file}`, "utf8");
const listOf = (ids: readonly string[]): ReviewPiece[] => [{ items: ids.map((key) => ({ key, ends: [] })) }];
const round = (points: readonly Point2D[], by = 1) => points.map((p): [number, number] => [Math.round(p.x * by), Math.round(p.y * by)]);

/** Everything the review shows of a pattern. */
async function reviewFinder(file: string): Promise<() => Promise<Found>> {
  const read = await strokesOf(file);
  hooks.limitStrokes = () => ({ ...read, dashed: new Map(read.dashed) });
  // Named here so the type check doesn't look for what the plugin adds to it.
  const review = "./review-pieces.test.ts";
  return async () => {
    const { reviewOf } = (await import(/* @vite-ignore */ review)) as { reviewOf: (file: string) => void };
    reviewOf(file);
    return hooks.limitFound!;
  };
}

async function strokesOf(file: string): Promise<Read> {
  vi.resetModules();
  hooks.limitValue = undefined;
  const { readStrokes, savedSvgStrokes, svgPages } = await import("./corpus-strokes");
  const svg = textOf(file);
  const pages = svgPages(svg);
  return pages.length > 0 ? readStrokes(pages) : savedSvgStrokes(svg);
}

/** What's kept with a size, which lines are joined, lines like a grainline, and lines to cut on that go together across sizes. */
async function extrasFinder(file: string): Promise<() => Promise<Found>> {
  const read = await strokesOf(file);
  return async () => {
    const [{ sizedPieces }, { findExtrasToKeep }, { guessCutStyles }, { computeStrokeComponents }, { findLinesLike }, { findCutOptions }, { cutsOnSizes }] = await Promise.all([
      import("./corpus-strokes"), import("./keep-extras"), import("./pieces"), import("./connectivity"), import("./similar-lines"), import("./cut-options"), import("./cut-sizes"),
    ]);
    const { strokes } = read;
    const styles = [...read.dashed].map(([key, dashed]) => ({ key, dashed }));
    const cut = guessCutStyles(strokes, styles).styleKeys;
    const kept = cut.slice(0, 3).map((key) => findExtrasToKeep(strokes, [key]));
    const kinds: Found["kinds"] = {
      "cut styles": listOf(cut),
      "kept grainlines": listOf(kept.flatMap((k, i) => k.grainlineIds.map((id) => `${i} ${id}`))),
      "kept folds": listOf(kept.flatMap((k, i) => k.foldMarkIds.map((id) => `${i} ${id}`))),
      "kept edges": listOf(kept.flatMap((k, i) => k.sharedEdgeIds.map((id) => `${i} ${id}`))),
      "lines like a grainline": listOf(kept.flatMap((k, i) => k.grainlineIds.slice(0, 1).flatMap((id) => findLinesLike(strokes, id).map((like) => `${i} ${like}`)))),
    };
    // Every line against every other: too slow for a pattern with lots of them.
    if (strokes.length <= 8000) {
      const joined = computeStrokeComponents(strokes);
      kinds["joined lines"] = listOf([...new Set([...joined.values()].filter((ids) => ids.length > 1).map((ids) => [...ids].sort().join(" ")))]);
    }
    const sized = sizedPieces({ ...read, dashed: new Map(read.dashed) });
    kinds["cuts across sizes"] = listOf(sized.pieces.flatMap(({ outlines }, i) => {
      if (outlines.length < 2) return [];
      const each = outlines.map(({ size, loop }) => ({ loop, options: findCutOptions(sized.strokes.filter((s) => s.styleKey === sized.sizeKeys[size] || !sized.sizeKeys.includes(s.styleKey)), loop.points, loop.styleKeys, { unitsPerInch: 72 }) }));
      return cutsOnSizes(each, 72).map((cuts) => `${i} ${cuts.map((c) => (c ? Math.round(c.share * 100) : "-")).join(",")}`);
    }));
    return { pieces: [], kinds };
  };
}

/** The outlines, pieces and what's kept with a size, to the last decimal: as a digest of each. In the edit view's units too, for the scaled options. */
async function exactFinder(file: string): Promise<() => Promise<Found>> {
  const read = await strokesOf(file);
  return async () => {
    const [{ sizedPieces, corpusSizes }, { findExtrasToKeep }, { DEFAULT_PIECE_OPTIONS, detectPieces, guessCutStyles, scalePieceOptions }, { findOutlines }, { sizeOutlines }] = await Promise.all([
      import("./corpus-strokes"), import("./keep-extras"), import("./pieces"), import("./outline-network"), import("./size-outlines"),
    ]);
    const digest = (found: unknown) => createHash("sha1").update(JSON.stringify(found, (_, v: unknown) => (v instanceof Map || v instanceof Set ? [...(v as Iterable<unknown>)] : v))).digest("hex");
    const kinds: Found["kinds"] = {};
    const { strokes } = read;
    const styles = [...read.dashed].map(([key, dashed]) => ({ key, dashed }));
    const cut = guessCutStyles(strokes, styles).styleKeys;
    const { strokes: sized, sizeKeys } = corpusSizes({ ...read, dashed: new Map(read.dashed) });
    kinds.sizes = listOf([digest(sizedPieces({ ...read, dashed: new Map(read.dashed) }))]);
    for (const [name, by] of [["", 1], [" scaled", 96 / 72]] as const) {
      const options = scalePieceOptions(DEFAULT_PIECE_OPTIONS, by);
      const at = (all: typeof strokes) => (by === 1 ? all : all.map((s) => ({ ...s, polylines: s.polylines.map((l) => ({ ...l, points: l.points.map((p) => ({ x: p.x * by, y: p.y * by })) })) })));
      const [lines, inSizes] = [at(strokes), at(sized)];
      kinds[`outlines${name}`] = listOf([...new Set(lines.map((s) => s.styleKey))].slice(0, 40).map((key) => digest(findOutlines(lines.filter((s) => s.styleKey === key), options.loop))));
      kinds[`pieces${name}`] = listOf([digest(detectPieces(lines, cut, options))]);
      kinds[`kept${name}`] = listOf(cut.slice(0, 5).map((key) => digest(findExtrasToKeep(lines, [key], options))));
      kinds[`size outlines${name}`] = listOf([digest(sizeOutlines(inSizes, sizeKeys, options))]);
    }
    return { pieces: [], kinds };
  };
}

/** What Clean up would draw, and what it isn't sure of. The pattern is opened once: it's only looked at. */
async function cleanUpFinder(file: string): Promise<() => Promise<Found>> {
  vi.resetModules();
  hooks.limitValue = undefined;
  const { openCorpusSvg } = await import("@/views/edit/engine/corpus-open.testing");
  const scope = openCorpusSvg(file);
  const { settings: opened } = await import("@/views/edit/engine/state");
  return async () => {
    const [{ planCleanUp }, { settings, setPaperScope }, { measured }, { flatPoints }] = await Promise.all([
      import("@/views/edit/engine/clean-up"), import("@/views/edit/engine/state"), import("./review-pictures"), import("@/views/edit/engine/clean-outline"),
    ]);
    Object.assign(settings, JSON.parse(JSON.stringify(opened)));
    setPaperScope(scope);
    const plan = planCleanUp();
    const planned = plan.layers.flatMap((l) => l.pieces);
    const toPoints = (points: readonly Point2D[]) => points.map((p) => ({ x: p.x * 0.75, y: p.y * 0.75 }));
    const place = (box: { minX: number; minY: number }) => `${Math.round(box.minX / 20)},${Math.round(box.minY / 20)}`;
    const all = planned.flatMap((p) => p.outlines.map((o) => ({ ...o, at: place(p.box) })));
    return {
      pieces: [],
      kinds: {
        "size styles": listOf(plan.sizes.map((s) => s.name)),
        "clean-up": [{ items: all.map((o) => ({ key: `${o.outline.size}`, ends: measured(toPoints(o.clean ? flatPoints(o.clean.path) : o.outline.loop.points)) })) }],
        "clean-up darts": listOf(all.flatMap((o) => o.darts.map((d) => `${o.outline.size} ${round(flatPoints(d.path), 0.1).join(" ")}`))),
        "clean-up marks": listOf([
          ...all.filter((o) => o.look).map((o) => `${o.outline.size} at ${o.at}: ${o.look!.why}`),
          ...planned.flatMap((p) => [...p.unclosed.map((size) => `${size} at ${place(p.box)}: not closed`), ...(p.missed ? [`${place(p.box)}: a size missed`] : [])]),
        ]),
      },
    };
  };
}

/** Where auto stitch puts the pages, as the review's eval has it. */
function placed(outlines: readonly PageOutline[], guess: StitchGuess): ReviewPiece {
  const numbers = getPageNumbers(guess.pageRange, outlines.length, guess.lineCount);
  const used = numbers.filter((n) => n >= 0).map((n) => outlines[n]);
  const [width, height] = [Math.max(0, ...used.map((p) => p.width)), Math.max(0, ...used.map((p) => p.height))];
  const byColumn = guess.lineDirection !== "row";
  const rows = byColumn ? Math.ceil(numbers.length / guess.lineCount) : guess.lineCount;
  const pages = numbers.flatMap((n, i) => {
    if (n < 0) return [];
    const [col, row] = byColumn ? [i % guess.lineCount, Math.floor(i / guess.lineCount)] : [Math.floor(i / guess.lineCount), i % guess.lineCount];
    return [{ n, x: col * (width - guess.horizontalMargin), y: (guess.verticalAlignment === "bottom" ? rows - 1 - row : row) * (height - guess.verticalMargin) }];
  });
  return {
    box: [0, 0, Math.max(...pages.map((p) => p.x + outlines[p.n].width)), Math.max(...pages.map((p) => p.y + outlines[p.n].height))],
    items: pages.map((p) => ({ key: `${p.n + 1}`, ends: [p.x, p.y].map(Math.round) })),
  };
}

async function stitchFinder(file: string, folder: string): Promise<() => Promise<Found>> {
  const kept = `${folder}/${file}.json`;
  if (!fs.existsSync(kept)) {
    const { pdfjsEngine } = await import("@/worker/pdf-engine/pdfjs-engine");
    const doc = await pdfjsEngine.open(new Uint8Array(fs.readFileSync(`${CORPUS}/${file}`)), "pdf");
    const read: PageOutline[] = [];
    for (let i = 0; i < doc.pageCount; i++) read.push(await doc.outline(i));
    doc.close();
    fs.writeFileSync(kept, JSON.stringify(read));
  }
  const text = fs.readFileSync(kept, "utf8");
  return async () => {
    const { detectStitching } = await import("@/lib/auto-stitch");
    // Read again each time, in case it's changed.
    const outlines = JSON.parse(text) as PageOutline[];
    const guess = detectStitching(outlines);
    const layout = guess && placed(outlines, guess);
    // The review's page has nothing to ask of one page, or of no guess.
    return { pieces: [], kinds: { stitching: layout && layout.items.length > 1 ? [layout] : [], guess: listOf(guess ? [`${guess.pageRange} | ${guess.lineCount} | ${guess.lineDirection} | ${guess.verticalAlignment} | ${guess.horizontalMargin} ${guess.verticalMargin}`] : []) } };
  };
}

describe.runIf(process.env.LIMITS_EVAL)("the app's fixed limits, on the pattern corpus", () => {
  it("compares what's found with each limit moved", async () => {
    const task = JSON.parse(fs.readFileSync(process.env.LIMITS_EVAL!, "utf8")) as Task;
    const { compareFound, judge, answered } = (await import(/* @vite-ignore */ pathToFileURL(path.resolve("scripts/limits-compare.mjs")).href)) as Compare;
    const answers = JSON.parse(textOf("answers.json"));
    const started = Date.now();
    const { file, finder } = task;
    const say = (line: object) => fs.appendFileSync(task.out, `${JSON.stringify({ file, finder, ...line })}\n`);
    const find = await { review: reviewFinder, extras: extrasFinder, "clean-up": cleanUpFinder, exact: exactFinder, stitch: stitchFinder }[finder](file, task.outlines);
    const read = Date.now() - started;

    const base = await withLimit(null, find);
    if (task.whole) {
      fs.writeFileSync(task.whole, JSON.stringify(base, null, 1));
      return;
    }
    const from = Date.now();
    // With nothing moved, nothing may change: neither run again, nor with each limit counted.
    expect(compareFound(base.kinds, (await withLimit(null, find)).kinds)).toEqual({});
    const each = Date.now() - from;
    const counted = await usesOf(find);
    const isSame = Object.keys(compareFound(base.kinds, counted.found.kinds)).length === 0;
    const items = Object.fromEntries(Object.entries(base.kinds).map(([kind, pieces]) => [kind, pieces.reduce((n, p) => n + p.items.length, 0)]));
    say({ base: items, read, each, countedSame: isSame, answered: answered(answers, file, base) });

    for (const run of task.runs) {
      if ((Date.now() - started) / 1000 > task.seconds) break;
      const reads = counted.uses.get(run.id);
      if (isSame && !reads) {
        say({ id: run.id, by: run.by, skipped: true });
        continue;
      }
      try {
        const now = await withLimit(run, find);
        say({ id: run.id, by: run.by, reads, changed: compareFound(base.kinds, now.kinds), judged: judge(answers, file, base, now) });
      } catch (e) {
        say({ id: run.id, by: run.by, reads, failed: `${e}` });
      }
      // So vitest hears from it: it reports an error when it doesn't for a minute.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    // Once more, in case one run could change the next.
    expect(compareFound(base.kinds, (await withLimit(null, find)).kinds)).toEqual({});
  }, 3_600_000);
});
