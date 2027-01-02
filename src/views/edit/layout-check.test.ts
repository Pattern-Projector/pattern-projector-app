import { beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { fitAndCheck } from "./engine/layout-check.testing";

/**
 * Fit on fabric on made-up pieces: many mixes of shape, grainline, number to cut, and fabric, each checked against what must be
 * true of any layout (layout-check.testing.ts). A mix is made from its number, so one that fails is the same each time.
 * `LAYOUT_MIXES=100-300` tries those instead of the usual few.
 */
const [FIRST, LAST] = (process.env.LAYOUT_MIXES ?? "1-24").split("-").map(Number);
const IN = 96;

let scope: paper.PaperScope;

beforeEach(() => {
  Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
  scope = new paper.PaperScope();
  scope.setup(new paper.Size(2000, 1500));
  Engine.setPaperScope(scope);
  Engine.settings.activeTool = "select";
});

/** Numbers that look random but are the same each time for a seed. */
function numbers(seed: number) {
  let state = seed * 2654435761 % 4294967296;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { between: (lo: number, hi: number) => lo + next() * (hi - lo), pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)], chance: (p: number) => next() < p };
}

type Spot = [x: number, y: number];

/** Shapes a piece can be, from its width and height. Each has a straight left side, which is its fold if it's cut on one. */
const SHAPES: Record<string, (w: number, h: number) => string> = {
  rectangle: (w, h) => `M0,0H${w}V${h}H0Z`,
  triangle: (w, h) => `M0,0L${w},${h}H0Z`,
  bodice: (w, h) => `M0,${h * 0.12}Q${w * 0.3},${h * 0.1} ${w * 0.35},0L${w * 0.75},${h * 0.06}Q${w * 0.65},${h * 0.35} ${w},${h * 0.4}L${w * 0.9},${h}H0Z`,
  corner: (w, h) => `M0,0H${w}V${h * 0.3}H${w * 0.3}V${h}H0Z`,
  slanted: (w, h) => `M0,0L${w * 0.6},${h * 0.1}L${w},${h}L0,${h * 0.9}Z`,
};

const HOW_DRAWN = ["closed", "separate lines", "left open", "in a group"] as const;

interface Piece {
  name: string;
  shape: keyof typeof SHAPES;
  size: Spot;
  at: Spot;
  how: (typeof HOW_DRAWN)[number];
  /** Which way the grainline runs, in degrees, or null for no grainline. */
  grain: number | null;
  arrows?: "both" | "start" | "end";
  /** Its ends only kept as points, with the line in a group of its own, as a saved pattern opens. */
  keptAsPoints?: boolean;
  cut: { count: number; onFold: boolean };
}

function draw({ name, shape, size: [w, h], at, how, grain, arrows = "both", keptAsPoints, cut }: Piece) {
  const layer = new scope.Layer({ name });
  const outline = new scope.Path({ pathData: SHAPES[shape](w, h), strokeColor: "#000", insert: false });
  outline.translate(new scope.Point(at));
  if (how === "separate lines") {
    for (const curve of outline.curves) layer.addChild(new scope.Path({ segments: [curve.segment1.clone(), curve.segment2.clone()], strokeColor: "#000", insert: false }));
  } else if (how === "in a group") {
    layer.addChild(new scope.Group({ children: [outline], insert: false }));
  } else {
    // Left open: its ends meet, but it isn't closed.
    if (how === "left open") {
      outline.closed = false;
      outline.add(outline.firstSegment.point);
    }
    layer.addChild(outline);
  }
  if (grain !== null) {
    const middle = new scope.Point(at).add([w * 0.15, h * 0.5]);
    const reach = new scope.Point({ length: Math.min(w, h) * 0.1, angle: grain });
    const ends = [middle.subtract(reach), middle.add(reach)];
    const line = new scope.Path.Line({ from: ends[0], to: ends[1], strokeColor: "#000" });
    const group = new scope.Group({ data: { isGrainline: true, grainlineArrows: arrows } });
    group.addChild(keptAsPoints ? new scope.Group([line]) : line);
    if (keptAsPoints) Object.assign(group.data, { startPt: ["Point", ends[0].x, ends[0].y], endPt: ["Point", ends[1].x, ends[1].y] });
    layer.addChild(group);
  }
  Engine.setCutting(layer, { rows: [{ fabric: "main", ...cut }], confirmed: true });
  // The left side is the fold, as if it had been picked.
  if (cut.onFold) Engine.setFoldEdgeAt(layer, new scope.Point(at).add([0, h * 0.5]), 20);
}

const fabric = (set: Partial<ReturnType<typeof Engine.activeFabric>>) => Object.assign(Engine.activeFabric(), { width: 45, length: 0, autoLength: false, unit: "in", gap: 0, nap: false, folded: false }, set);

describe("Fit on fabric on made-up pieces", () => {
  for (let seed = FIRST; seed <= LAST; seed++) {
    it(`mix ${seed}`, async () => {
      // Vitest gives up on tests that never pause.
      await new Promise((done) => setTimeout(done));
      const { between, pick, chance } = numbers(seed);
      let x = 0;
      const pieces = Array.from({ length: Math.round(between(2, 5)) }, (_, i): Piece => {
        const size: Spot = [between(2, 18) * IN, between(3, 24) * IN];
        const onFold = chance(0.3);
        const piece: Piece = {
          name: `Piece ${i + 1}`, shape: pick(Object.keys(SHAPES)), size, at: [x, 0], how: pick(HOW_DRAWN),
          // Along the fold, for one cut on it.
          grain: chance(0.1) ? null : onFold ? 90 : pick([90, -90, 0, 45, between(-180, 180)]),
          arrows: pick(["both", "both", "start", "end"] as const), keptAsPoints: chance(0.25),
          cut: { count: pick(onFold ? [1, 2] : [1, 2, 3, 4]), onFold },
        };
        x += size[0] + IN;
        return piece;
      });
      pieces.forEach(draw);
      const set = { width: pick([36, 45, 60]), length: pick([0, 0, 36, 108]), gap: pick([0, 0.25, 1]), nap: chance(0.4), folded: chance(0.4) };
      fabric(set);
      const told = `${JSON.stringify(set)}\n${pieces.map((p) => JSON.stringify(p)).join("\n")}`;
      const first = fitAndCheck();
      expect(first.problems, told).toEqual([]);
      // Again, from where they are now.
      const second = fitAndCheck();
      expect(second.problems, `the second time, ${told}`).toEqual([]);
      expect(second.placed).toBe(first.placed);
      // And with the fabric folded, or opened out.
      Engine.setFabricFolded(Engine.activeFabric(), !set.folded);
      expect(fitAndCheck().problems, `folded or opened out after, ${told}`).toEqual([]);
    });
  }
});
