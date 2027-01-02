import { afterEach, beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import type { AlterMode, BustPatternType } from "./types";

const P = (x: number, y: number) => new paper.Point(x, y);

/** As good as the same place, in pattern units (about 1/100 in): a seam is smoothed a hair differently near where its line ends. */
const CLOSE = 1;

/** How a cutting line can be drawn: closed, or as open lines that go round, as from a PDF. */
const DRAWN = ["closed", "one open line", "separate lines"] as const;
type Drawn = (typeof DRAWN)[number];

/** Many patterns draw a piece's cutting line as open lines. Every alteration has to do the same to it as to a closed one. */
describe("a cutting line drawn as open lines", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    AlterEngine.setSeamAllowance("0");
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  const SKIRT = "M0 0 L960 0 L960 1920 L0 1920 Z";
  const SLEEVE = "M0 500 C160 470 170 390 240 300 C310 210 380 0 600 0 C820 0 890 210 960 300 C1030 390 1040 470 1200 500 L1000 2000 L200 2000 Z";
  const BODICE = "M60 396 L262 300 L574 146 L761 425 L790 694 L1020 876 L1020 1740 L473 1740 L60 1740 Z";

  function draw(pathData: string, how: Drawn) {
    // The bust template starts at the size it was last.
    localStorage.clear();
    const layer = new scope.Layer({ name: "Piece" });
    layer.activate();
    Engine.settings.activeLayerName = "Piece";
    const style = { strokeColor: "#000000", parent: layer };
    const whole = new scope.Path({ pathData, insert: false });
    if (how === "closed") new scope.Path({ pathData, ...style });
    else if (how === "one open line") {
      const [first] = whole.segments;
      new scope.Path({ segments: [...whole.segments.map((s) => s.clone()), new scope.Segment(first.point, first.handleIn)], ...style });
    } else for (const curve of whole.curves) new scope.Path({ segments: [new scope.Segment(curve.point1, undefined, curve.handle1), new scope.Segment(curve.point2, curve.handle2)], ...style });
  }

  /** Alters the piece, and gives the lines it's left with. */
  function altered(pathData: string, how: Drawn, make: () => void) {
    draw(pathData, how);
    make();
    const ready = AlterEngine.isAlterationReady();
    const before = new Set(scope.project.layers.map((l) => l.id));
    if (ready) AlterEngine.commitAlteration();
    const made = scope.project.layers.filter((l) => l.visible && l.name !== "Piece" && (!before.has(l.id) || l.children.length > 0));
    const lines = made.flatMap((l) => l.getItems({ class: scope.Path, match: (i: paper.Item) => !i.data?.isHelper }) as paper.Path[]).map((p) => p.clone({ insert: false }) as paper.Path);
    AlterEngine.cancelAlteration();
    scope.project.clear();
    return { ready, lines };
  }

  /** The furthest any of `lines` is from `others`. */
  const furthest = (lines: paper.Path[], others: paper.Path[]) =>
    Math.max(0, ...lines.flatMap((l) => Array.from({ length: 41 }, (_, i) => l.getPointAt(Math.max(0, l.length - 1e-6) * (i / 40)))).map((pt) => Math.min(...others.map((o) => o.getNearestPoint(pt).getDistance(pt)))));

  const drag = (at: Record<string, paper.Point>) => {
    for (const [key, pt] of Object.entries(at)) {
      AlterEngine.openDefinition()!.moveHandle!(key, pt);
      AlterEngine.openDefinition()!.dropHandle?.();
    }
  };
  /** Starts an alteration, sets it up and gives it its amount. */
  const start = (mode: AlterMode, preset: string | undefined, inches: number, set: () => void = () => {}) => (direction: "add" | "remove" = "add") => {
    AlterEngine.startAlteration(mode, preset);
    AlterEngine.useSeamAllowance("0");
    set();
    alter.spreadAmount = inches;
    alter.spreadUnit = "in";
    alter.spreadDirection = direction;
    AlterEngine.refreshAlteration();
  };
  const slash = (set: () => void = () => {}) => start("slash_spread", undefined, 1, () => {
    AlterEngine.performSlash(P(-20, 700), P(980, 700), []);
    set();
  });
  const sleeve = { cap: P(600, 0), left: P(0, 500), right: P(1200, 500), hem: P(600, 2000) };
  const bust = (style: BustPatternType, endsAtWaist: boolean) => (direction: "add" | "remove" = "add") => {
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType(style);
    AlterEngine.setBustEndsAtWaist(endsAtWaist);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 960, 1920));
    AlterEngine.applyBustAdjust(1, "in", direction);
  };

  const cases: [string, string, (direction?: "add" | "remove") => void][] = [
    ["a straight slash and spread", SKIRT, slash()],
    ["an L-shaped slash and spread", SKIRT, slash(() => AlterEngine.performSlash(P(400, -20), P(980, 700), [P(400, 700)]))],
    ["a slash and spread turned to L-shaped", SKIRT, slash(() => AlterEngine.setCutShape("l"))],
    ["an even slash and spread", SKIRT, slash(() => (alter.spreadType = "parallel"))],
    ["a slash and spread with a relief cut", SKIRT, slash(() => AlterEngine.setRelief(true))],
    ["a relief cut moved", SKIRT, slash(() => { AlterEngine.setRelief(true); AlterEngine.moveReliefEnd("start", P(500, 30)); })],
    ["several cuts", SKIRT, slash(() => AlterEngine.setSeveralCuts(true))],
    ["lengthen or shorten", SKIRT, start("slash_spread", "lengthen", 1)],
    ["a new dart", SKIRT, start("dart", undefined, 1, () => drag({ seam: P(480, 0), point: P(480, 400) }))],
    ["a wedge moved", SKIRT, start("dart", "wedge", 1, () => drag({ apex: P(480, 900), source: P(480, 0), target: P(960, 900) }))],
    ["a fish-eye", SKIRT, start("dart", "fishEye", 1, () => drag({ end0: P(480, 300), end1: P(480, 900) }))],
    ["the tummy", SKIRT, start("tummy_adjustment", undefined, 1, () => drag({ centreTop: P(0, 0), sideTop: P(960, 0), centre: P(0, 384), side: P(960, 384) }))],
    ["the bicep", SLEEVE, start("bicep_adjustment", undefined, 1, () => drag(sleeve))],
    ["the sleeve cap", SLEEVE, start("cap_fit", undefined, 0.5, () => drag(sleeve))],
    ["a seam", SKIRT, () => AlterEngine.startAlteration("add_seam")],
    ...(["dartless", "darted", "waist_dart", "waist_darted"] as BustPatternType[]).flatMap((style) =>
      [true, false].map((w): [string, string, (d?: "add" | "remove") => void] => [`the bust, ${style}, ${w ? "to the waist" : "past the waist"}`, BODICE, bust(style, w)])),
  ];
  // With no dart on the piece, there's none for these to make smaller.
  const ONLY_ADDS = ["a new dart", "the tummy"];
  for (const direction of ["add", "remove"] as const) {
    for (const [name, outline, make] of cases) {
      if (direction === "remove" && ONLY_ADDS.includes(name)) continue;
      it(`${name}, ${direction === "add" ? "bigger" : "smaller"}: the same as on a closed one`, () => {
        const want = altered(outline, "closed", () => make(direction));
        expect(want.ready).toBe(true);
        for (const how of DRAWN.slice(1)) {
          const got = altered(outline, how, () => make(direction));
          expect(got.ready).toBe(true);
          expect(furthest(want.lines, got.lines)).toBeLessThan(CLOSE);
          expect(furthest(got.lines, want.lines)).toBeLessThan(CLOSE);
        }
      });
    }
  }
});
