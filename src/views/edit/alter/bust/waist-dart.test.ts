import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";
import { trueWaistDart } from "./variants";

const IN = 96;
const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);

/** A bodice front with only a waist dart, as the template draws one, and a little below the waist. */
function waistDartBodice(scope: paper.PaperScope) {
  const layer = new scope.Layer({ name: "Bodice" });
  layer.activate();
  const outline: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [4.3, 17.5], [0, 17.5]];
  new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black" });
  new scope.Path({ segments: [at(3.2, 17.5), at(3.75, 11.5), at(4.3, 17.5)], strokeColor: "black" });
  Engine.settings.activeLayerName = layer.name;
}

/** A bodice front finishing at an angled, curved waist (CF vertical at x = 0, waist sloping up to the side and dipping around the dart). */
function curvedWaistBodice(scope: paper.PaperScope) {
  const layer = new scope.Layer({ name: "CurvedBodice" });
  layer.activate();
  const outline: [number, number][] = [
    [0, 3.5],
    [2.1, 2.5],
    [5.35, 0.9],
    [7.3, 3.8],
    [7.6, 6.6],
    [10, 8.5],
    [10, 14.9],
    [4.4, 17.2],
    [3.1, 17.1],
    [0, 17.0],
  ];
  new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black" });
  new scope.Path({ segments: [at(3.1, 17.1), at(3.75, 11.5), at(4.4, 17.2)], strokeColor: "black" });
  Engine.settings.activeLayerName = layer.name;
}

describe("bust adjustment: waist dart only", () => {
  beforeEach(() => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2000));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    waistDartBodice(scope);
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("waist_dart");
    // The template's waist on the piece, 17 in down.
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
  });

  it("has a waist dart and no side dart", () => {
    const keys = Object.keys(AlterEngine.alterState.bustTemplate!.extraPoints || {});
    expect(keys).toEqual(["waistDartCentre", "waistDartPoint", "waistDartLeft", "waistDartRight"]);
  });

  it("uses short waist dart labels and places all waist dart labels below their nodes", () => {
    const helperGroup = AlterEngine.alterState.helperGroup!;
    const texts = helperGroup.getItems({ match: (i: paper.Item) => i instanceof paper.PointText }) as paper.PointText[];
    const contents = texts.map((txt) => txt.content);
    expect(contents).toContain("Dart centre");
    expect(contents).toContain("Dart point");
    expect(contents).toContain("Dart left");
    expect(contents).toContain("Dart right");

    const ep = AlterEngine.alterState.bustTemplate!.extraPoints!;
    const pointLabel = texts.find((txt) => txt.content === "Dart point")!;
    const centreLabel = texts.find((txt) => txt.content === "Dart centre")!;
    const leftLabel = texts.find((txt) => txt.content === "Dart left")!;
    const rightLabel = texts.find((txt) => txt.content === "Dart right")!;
    expect(pointLabel.point.y).toBeGreaterThan(ep.waistDartPoint.y);
    expect(centreLabel.point.y).toBeGreaterThan(ep.waistDartCentre.y);
    expect(leftLabel.point.y).toBeGreaterThan(ep.waistDartLeft.y);
    expect(rightLabel.point.y).toBeGreaterThan(ep.waistDartRight.y);
  });

  it("uses purple for the original outline ghost, omits angles, and omits extra bust-to-waist lines", () => {
    const helperGroup = AlterEngine.alterState.helperGroup!;
    const ghosts = helperGroup.getItems({
      match: (i: paper.Item) => Boolean(i.data?.isOriginalGhost) && i instanceof paper.Path,
    }) as paper.Path[];
    expect(ghosts.length).toBeGreaterThan(0);
    for (const ghost of ghosts) {
      expect(ghost.strokeColor?.toCSS(true)).toBe("#7341a8");
    }

    const texts = helperGroup.getItems({ match: (i: paper.Item) => i instanceof paper.PointText }) as paper.PointText[];
    expect(texts.some((txt) => /\bin\b|\bcm\b/.test(txt.content))).toBe(true);
    expect(texts.some((txt) => txt.content.includes("°"))).toBe(false);

    const t = AlterEngine.alterState.bustTemplate!;
    const hasLineBetween = (a: paper.Point, b: paper.Point) =>
      helperGroup.getItems({
        match: (i: paper.Item) =>
          i instanceof paper.Path &&
          i.segments.length === 2 &&
          ((i.firstSegment.point.getDistance(a) < 1 && i.lastSegment.point.getDistance(b) < 1) ||
            (i.lastSegment.point.getDistance(a) < 1 && i.firstSegment.point.getDistance(b) < 1)),
      }).length > 0;
    expect(hasLineBetween(t.apex, t.waistPoint)).toBe(false);
    expect(hasLineBetween(t.apex, t.extraPoints!.waistDartCentre)).toBe(false);
  });

  it("turns the side out with the bust point, keeps the side seam's length, and puts what's added into the waist dart", () => {
    const base = AlterEngine.alterState.baseBustTemplate!;
    const baseSide = base.armscyeSide.getDistance(base.waistSide);
    const dartOf = (b: typeof base) => b.extraPoints!.waistDartLeft.getDistance(b.extraPoints!.waistDartRight);
    const sewn = (b: typeof base) => b.waistCenter.getDistance(b.extraPoints!.waistDartLeft) + b.extraPoints!.waistDartRight.getDistance(b.waistSide);
    const [baseDart, baseSewn] = [dartOf(base), sewn(base)];

    AlterEngine.applyBustAdjust(1, "in", "add");
    const t = AlterEngine.alterState.bustTemplate!;
    const out = t.waistSide.subtract(base.waistSide).dot(base.waistSide.subtract(base.waistCenter).normalize());
    // The waist goes out by what the dart takes up, and the side seam curves out a little to get there.
    expect(out / IN).toBeCloseTo(1, 0);
    expect(Math.abs(t.armscyeSide.getDistance(t.waistSide) - baseSide)).toBeLessThan(0.1 * IN);

    // The waist sews up the same size: the dart takes up all of what was added.
    expect(Math.abs(dartOf(t) - baseDart - IN)).toBeLessThan(0.1 * IN);
    expect(Math.abs(sewn(t) - baseSewn)).toBeLessThan(1);
  });

  it("takes in (SBA): the dart gets narrower", () => {
    const base = AlterEngine.alterState.baseBustTemplate!;
    const baseDart = base.extraPoints!.waistDartLeft.getDistance(base.extraPoints!.waistDartRight);
    AlterEngine.applyBustAdjust(0.25, "in", "remove");
    const t = AlterEngine.alterState.bustTemplate!;
    expect(t.extraPoints!.waistDartLeft.getDistance(t.extraPoints!.waistDartRight)).toBeLessThan(baseDart);
  });

  it("applied: the waist dart's legs are drawn on the piece, and no side dart", () => {
    AlterEngine.applyBustAdjust(1, "in", "add");
    AlterEngine.commitAlteration();
    const legs = Engine.paperScope!.project.getItems({ match: (i: paper.Item) => !!i.data?.isDartLeg });
    expect(legs.map((l) => l.data.dartType).sort()).toEqual(["waist", "waist"]);
  });
});

describe("bust adjustment: angled/curved waist & ends at waist", () => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2000));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    curvedWaistBodice(scope);
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("waist_dart");
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
  });

  const placeCurvedMarks = () => {
    AlterEngine.updateBustHandle("cfNeck", at(0, 3.5));
    AlterEngine.updateBustHandle("waistCenter", at(0, 17.0));
    AlterEngine.updateBustHandle("waistSide", at(10, 14.9));
    AlterEngine.updateBustHandle("apex", at(3.75, 10));
    AlterEngine.updateBustHandle("waistDartPoint", at(3.75, 11.5));
    AlterEngine.updateBustHandle("waistDartLeft", at(3.1, 17.1));
    AlterEngine.updateBustHandle("waistDartRight", at(4.4, 17.2));
  };

  it("uses cfNeck to keep CF vertical and bust-to-waist slash parallel to CF on an angled waist", () => {
    placeCurvedMarks();
    const t = AlterEngine.alterState.bustTemplate!;
    // CF line is vertical even though the waist slopes ~11.9 deg up toward the side seam.
    expect(t.cfNeck.x).toBeCloseTo(t.waistCenter.x, 2);
    expect(t.waistPoint.x).toBeCloseTo(t.apex.x, 1);

    const base = AlterEngine.alterState.baseBustTemplate!;
    const baseDartSep = base.extraPoints!.waistDartLeft.getDistance(base.extraPoints!.waistDartRight);
    const baseSewn =
      base.waistCenter.getDistance(base.extraPoints!.waistDartLeft) +
      base.extraPoints!.waistDartRight.getDistance(base.waistSide);
    const centreLeg = (b: typeof base) => b.extraPoints!.waistDartLeft.subtract(b.waistCenter);
    const baseLeg = centreLeg(base);

    AlterEngine.applyBustAdjust(1, "in", "add");
    const after = AlterEngine.alterState.bustTemplate!;
    // FBA spreads horizontally along uSide (perpendicular to CF) and drops waistCenter straight down CF.
    expect(after.waistCenter.x).toBeCloseTo(base.waistCenter.x, 2);
    expect(after.waistCenter.y).toBeGreaterThan(base.waistCenter.y);
    // What's added at the centre front is beside the bust point, which stays.
    expect(after.apex.x).toBeCloseTo(base.apex.x, 1);
    expect(after.apex.y).toBeCloseTo(base.apex.y, 1);

    // Dart widens and its leg by the centre goes down with the centre front, and out by the amount.
    const afterDartSep = after.extraPoints!.waistDartLeft.getDistance(after.extraPoints!.waistDartRight);
    expect(afterDartSep).toBeGreaterThan(baseDartSep + 0.8 * IN);
    // Truing the dart can lengthen the leg a little.
    expect(centreLeg(after).getDistance(baseLeg.add(new paper.Point(IN, 0)))).toBeLessThan(IN / 2);
    const afterSewn =
      after.waistCenter.getDistance(after.extraPoints!.waistDartLeft) +
      after.extraPoints!.waistDartRight.getDistance(after.waistSide);
    expect(afterSewn).toBeCloseTo(baseSewn, -1);
  });

  it("keeps the curved waist hem solid when bustEndsAtWaist is enabled, commits cleanly, and reopens with state", () => {
    placeCurvedMarks();
    AlterEngine.setBustEndsAtWaist(true);

    const outlineNow = scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!
      .getItem({ match: (i: paper.Item) => i instanceof scope.Path && i.closed && !i.data?.isHelper }) as paper.Path;
    expect(outlineNow.opacity).toBe(1);
    expect(outlineNow.dashArray).toEqual([]);

    AlterEngine.applyBustAdjust(1, "in", "add");
    AlterEngine.commitAlteration();

    const alteredLayer = scope.project.layers.find((l) => l.name === "CurvedBodice (Altered)");
    expect(alteredLayer).toBeDefined();
    expect(alteredLayer!.data?.alterationRecord?.settings?.bustEndsAtWaist).toBe(true);
    const closedOutlines = alteredLayer!.children.filter(
      (c): c is paper.Path => c instanceof scope.Path && c.closed && !c.data?.isHelper
    );
    expect(closedOutlines.length).toBe(1);
    // The waist hem dip near x = 4.4 in is still preserved on the committed closed outline.
    expect(closedOutlines[0].bounds.bottom).toBeGreaterThan(at(0, 17.0).y);

    AlterEngine.reopenAlteration(alteredLayer!);
    expect(AlterEngine.alterState.bustEndsAtWaist).toBe(true);
    expect(AlterEngine.alterState.bustTemplate?.cfNeck.x).toBeCloseTo(at(0, 3.5).x, 1);
    expect(AlterEngine.alterState.bustTemplate?.cfNeck.y).toBeCloseTo(at(0, 3.5).y, 1);
  });

  it("trueWaistDart aligns cap with sloped waist seam without excessive symmetric overshoot", () => {
    const wCenter = at(0, 17.0);
    const wSide = at(10, 14.9);
    const dPt = at(3.75, 11.5);
    const lLeg = at(3.1, 17.1);
    const rLeg = at(4.4, 17.2);
    const trued = trueWaistDart(dPt, lLeg, rLeg, wCenter, wSide);
    const bisect = trued.leftLeg.subtract(dPt).normalize().add(trued.rightLeg.subtract(dPt).normalize()).normalize();
    const capDist = trued.capPoint.getDistance(dPt);
    expect(capDist).toBeGreaterThanOrEqual(trued.truedLength * 0.95);
    expect(capDist).toBeLessThanOrEqual(trued.truedLength * 1.15);
    expect(trued.capPoint.subtract(dPt).normalize().dot(bisect)).toBeCloseTo(1, 3);
  });
});

function createOutlinesBodice(scope: paper.PaperScope, name: string, insetPx: number) {
  const layer = new scope.Layer({ name });
  layer.activate();
  const outerCoords: [number, number][] = [
    [0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [0, 17.5],
  ];
  const outer = new scope.Path({
    segments: outerCoords.map(([x, y]) => at(x, y)),
    closed: true,
    strokeColor: "black",
    data: { isSeamAllowance: true, seamLinkId: "bodice-sa" },
  });
  const innerCoords: [number, number][] = [
    [0, 3.5 + insetPx / IN],
    [2.1, 2.5 + insetPx / IN],
    [5.35, 0.9 + insetPx / IN],
    [7.3 - insetPx / IN, 3.8],
    [7.6 - insetPx / IN, 6.6],
    [10 - insetPx / IN, 8.5 + insetPx / IN],
    [10 - insetPx / IN, 17.5 - insetPx / IN],
    [0, 17.5 - insetPx / IN],
  ];
  const stitch = new scope.Path({
    segments: innerCoords.map(([x, y]) => at(x, y)),
    closed: true,
    strokeColor: "black",
    dashArray: [6, 4],
    data: { seamLinkId: "bodice-sa" },
  });
  new scope.Group({ children: [stitch, outer] });
  Engine.settings.activeLayerName = layer.name;
  return { outerRight: outer.bounds.right, outerBottom: outer.bounds.bottom, stitchRight: stitch.bounds.right, stitchBottom: stitch.bounds.bottom };
}

describe("bust adjustment: cutting and stitching outlines together", () => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1400, 2200));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
  });

  it("alters both solid cutting and dashed stitching outlines when bustEndsAtWaist is enabled", () => {
    const initial = createOutlinesBodice(scope, "SaEndsWaist", 36);
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("waist_dart");
    AlterEngine.setBustEndsAtWaist(true);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    AlterEngine.updateBustHandle("waistCenter", at(0, 17.5));
    AlterEngine.updateBustHandle("waistSide", at(10, 17.5));

    AlterEngine.applyBustAdjust(1.5, "in", "add");
    AlterEngine.commitAlteration();

    const alteredLayer = scope.project.layers.find((l) => l.name === "SaEndsWaist (Altered)")!;
    expect(alteredLayer).toBeDefined();
    const outlines = alteredLayer.getItems({
      match: (i: paper.Item) => i instanceof scope.Path && i.closed && !i.data?.isHelper && !i.parent?.data?.isBustPointMark,
    }) as paper.Path[];
    expect(outlines.length).toBe(2);

    outlines.sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);
    const [cutLine, stitchLine] = outlines;
    expect(cutLine.dashArray).toEqual([]);
    expect(stitchLine.dashArray).toEqual([6, 4]);
    expect(cutLine.bounds.right).toBeGreaterThan(initial.outerRight + 0.5 * IN);
    expect(stitchLine.bounds.right).toBeGreaterThan(initial.stitchRight + 0.5 * IN);
    expect(stitchLine.bounds.right).toBeLessThan(cutLine.bounds.right);
    expect(cutLine.bounds.bottom).toBeGreaterThan(initial.outerBottom + 0.2 * IN);
    expect(stitchLine.bounds.bottom).toBeGreaterThan(initial.stitchBottom + 0.2 * IN);
    expect(stitchLine.bounds.bottom).toBeLessThan(cutLine.bounds.bottom);

    const strayGhosts = scope.project.getItems({ match: (i: paper.Item) => Boolean(i.data?.isOriginalGhost) });
    expect(strayGhosts.length).toBe(0);
  });

  it("alters and reconnects both cutting and stitching outlines when continuing past waist with a side dart", () => {
    const initial = createOutlinesBodice(scope, "SaPastWaist", 36);
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("darted");
    AlterEngine.setBustEndsAtWaist(false);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    AlterEngine.updateBustHandle("waistCenter", at(0, 17.0));
    AlterEngine.updateBustHandle("waistSide", at(10, 17.0));

    AlterEngine.applyBustAdjust(1.5, "in", "add");
    AlterEngine.commitAlteration();

    const alteredLayer = scope.project.layers.find((l) => l.name === "SaPastWaist (Altered)")!;
    expect(alteredLayer).toBeDefined();
    const outlines = alteredLayer.getItems({
      match: (i: paper.Item) => i instanceof scope.Path && i.closed && !i.data?.isHelper && !i.parent?.data?.isBustPointMark,
    }) as paper.Path[];
    expect(outlines.length).toBe(2);

    outlines.sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);
    const [cutLine, stitchLine] = outlines;
    expect(cutLine.dashArray).toEqual([]);
    expect(stitchLine.dashArray).toEqual([6, 4]);
    expect(cutLine.bounds.right).toBeGreaterThan(initial.outerRight + 0.5 * IN);
    expect(stitchLine.bounds.right).toBeGreaterThan(initial.stitchRight + 0.5 * IN);
    expect(stitchLine.bounds.right).toBeLessThan(cutLine.bounds.right);
    expect(cutLine.bounds.bottom).toBeGreaterThan(initial.outerBottom + 0.2 * IN);
    expect(stitchLine.bounds.bottom).toBeGreaterThan(initial.stitchBottom + 0.2 * IN);
    expect(stitchLine.bounds.bottom).toBeLessThan(cutLine.bounds.bottom);

    const openPieces = alteredLayer.getItems({
      match: (i: paper.Item) =>
        i instanceof scope.Path && !i.closed && !i.data?.isHelper && !i.data?.isDartLeg && !i.parent?.data?.isBustPointMark,
    });
    expect(openPieces.length).toBe(0);
  });
});


describe("bust adjustment: the waist dart is drawn once", () => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2000));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
  });

  const markDart = (tip: [number, number], left: [number, number], right: [number, number]) => {
    AlterEngine.updateBustHandle("waistDartPoint", at(...tip));
    AlterEngine.updateBustHandle("waistDartLeft", at(...left));
    AlterEngine.updateBustHandle("waistDartRight", at(...right));
  };

  /** Loose lines on the piece other than the new dart's legs. */
  const looseLines = (name: string) =>
    scope.project.layers.find((l) => l.name === name)!.getItems({
      match: (i: paper.Item) =>
        i instanceof scope.Path && !i.closed && !i.data?.isHelper && !i.data?.isDartLeg && !i.parent?.data?.isBustPointMark,
    });
  const legs = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isDartLeg });

  for (const endsAtWaist of [false, true]) {
    it(`replaces the pattern's own dart lines (${endsAtWaist ? "ends at the waist" : "continues past it"})`, () => {
      waistDartBodice(scope);
      AlterEngine.startBustAdjustment();
      AlterEngine.setBustPatternType("waist_dart");
      AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
      if (endsAtWaist) {
        AlterEngine.updateBustHandle("waistCenter", at(0, 17.5));
        AlterEngine.updateBustHandle("waistSide", at(10, 17.5));
      }
      markDart([3.75, 11.5], [3.2, 17.5], [4.3, 17.5]);
      AlterEngine.setBustEndsAtWaist(endsAtWaist);
      AlterEngine.applyBustAdjust(1, "in", "add");
      AlterEngine.commitAlteration();

      expect(looseLines("Bodice (Altered)")).toHaveLength(0);
      expect(legs()).toHaveLength(2);
    });
  }

  it("moves a dart that's a notch in the outline, and draws no second one", () => {
    const layer = new scope.Layer({ name: "Notch" });
    layer.activate();
    const o: [number, number][] = [
      [0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 14.9],
      [4.4, 17.2], [3.75, 11.5], [3.1, 17.1], [0, 17.0],
    ];
    new scope.Path({ segments: o.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black" });
    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("waist_dart");
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    AlterEngine.updateBustHandle("cfNeck", at(0, 3.5));
    AlterEngine.updateBustHandle("waistCenter", at(0, 17.0));
    AlterEngine.updateBustHandle("waistSide", at(10, 14.9));
    AlterEngine.updateBustHandle("apex", at(3.75, 10));
    markDart([3.75, 11.5], [3.1, 17.1], [4.4, 17.2]);
    AlterEngine.setBustEndsAtWaist(true);
    AlterEngine.applyBustAdjust(1, "in", "add");
    const tip = AlterEngine.alterState.bustTemplate!.extraPoints!.waistDartPoint.clone();
    AlterEngine.commitAlteration();

    expect(legs()).toHaveLength(0);
    expect(looseLines("Notch (Altered)")).toHaveLength(0);
    const outline = scope.project.layers.find((l) => l.name === "Notch (Altered)")!.getItems({
      match: (i: paper.Item) => i instanceof scope.Path && i.closed && !i.data?.isHelper && !i.parent?.data?.isBustPointMark,
    })[0] as paper.Path;
    // The notch's tip is where the template's dart point is.
    expect(Math.min(...outline.segments.map((s) => s.point.getDistance(tip)))).toBeLessThan(1);
  });
});

describe("bust adjustment: the top of a template with no shoulder node", () => {
  // The shoulder is lower than the template's, with the armhole point as the template has it.
  const outline: [number, number][] = [[0, 3.5], [2.5, 1.2], [6.8, 2.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [0, 17.5]];
  let scope: paper.PaperScope;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2000));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black" });
    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
  });

  const shading = () => AlterEngine.alterState.helperGroup!.children.find((c) => c.data?.isBlockOverlay) as paper.Path;
  const place = () => AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));

  it.each(["darted", "waist_dart", "waist_darted"] as const)("follows the piece's shoulder (%s)", (style) => {
    AlterEngine.setBustPatternType(style);
    place();
    expect(shading().bounds.top).toBeCloseTo(at(2.5, 1.2).y, 0);
    for (const corner of [at(2.5, 1.2), at(6.8, 2.8)]) {
      expect(shading().getNearestPoint(corner).getDistance(corner)).toBeLessThan(1);
    }
  });

  it("is left as it is where the shoulder has its own node", () => {
    AlterEngine.setBustPatternType("dartless");
    place();
    expect(shading().getNearestPoint(at(6.8, 2.8)).getDistance(at(6.8, 2.8))).toBeGreaterThan(10);
  });

  it("is the template's own until it's on the piece", () => {
    AlterEngine.setBustPatternType("darted");
    AlterEngine.initBustTemplate(new scope.Rectangle(2000, 60, 10 * IN, (17 * IN) / 0.85));
    expect(shading().bounds.top).toBeLessThan(at(0, 0.5).y);
  });
});

describe("bust adjustment: the grainline", () => {
  it.each([true, false])("stays straight, vertical and the same length (ends at waist: %s)", (endsAtWaist) => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2000));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    waistDartBodice(scope);
    // As Split leaves a printed one: a guide, the printed shaft and arrowheads over it, as separate lines.
    const a = at(1.5, 7);
    const b = at(1.5, 13);
    const by = (p: paper.Point, x: number, y: number) => p.add(new paper.Point(x, y));
    const printed = [[a, b], [by(a, -4, 8), a, b, by(b, 4, -8)], [a, by(a, 4, 8)], [by(b, -4, -8), b]].map(
      (segments) => new scope.Path({ segments, strokeColor: "black" }),
    );
    printed[0].data = { splitGuide: true };
    new scope.Group({ children: printed, data: { isGrainline: true, madeBySplit: true, startPt: a, endPt: b } });
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("waist_dart");
    AlterEngine.setBustEndsAtWaist(endsAtWaist);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    for (const amount of [1, 1.5]) {
      AlterEngine.applyBustAdjust(amount, "in", "add");
      const layer = scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
      const grain = Engine.getGrainline(layer)!;
      expect(grain.b.x).toBeCloseTo(grain.a.x, 3);
      expect(grain.a.getDistance(grain.b)).toBeCloseTo(6 * IN, 3);
      // Its lines are still its own, not joined to each other or into a loop.
      const group = layer.getItem({ match: (i: paper.Item) => !!i.data?.isGrainline });
      const lines = group.children.filter((c): c is paper.Path => c instanceof scope.Path);
      expect(lines).toHaveLength(4);
      expect(lines.some((l) => l.closed)).toBe(false);
      expect(Math.max(...lines.map((l) => l.bounds.width))).toBeLessThan(IN / 2);
    }
  });
});

describe.each([["waist_dart", "a waist dart"], ["waist_darted", "both darts"]] as const)("bust adjustment (%s) with %s: the rest of the piece", (style, _called) => {
  let scope: paper.PaperScope;
  type Points = [number, number][];
  const FRONT: Points = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 21], [0, 21]];
  const SHORT: Points = FRONT.map(([x, y]) => [x, Math.min(y, 17.5)]);
  const smaller = (points: Points): Points => points.map(([x, y]) => [x > 5 ? x - 1.5 : x, y > 15 ? y - 0.4 : y + 0.2]);
  const piece = () => scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
  const line = (name: string) => piece().getItem({ match: (i: paper.Item) => i.data?.called === name }) as paper.Path;
  const draw = (name: string, points: Points, closed: boolean) =>
    new scope.Path({ segments: points.map(([x, y]) => at(x, y)), closed, data: { called: name }, strokeColor: "black" });
  const crossings = (name: string) => line(name).getIntersections(line(name), (c: paper.CurveLocation) => c.isCrossing()).length;

  const adjust = (lines: Record<string, Points>, endsAtWaist: boolean, direction: "add" | "remove", amount: number, more = () => {}, legsOff = 0) => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2200));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    for (const [name, points] of Object.entries(lines)) draw(name, points, true);
    more();
    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType(style);
    AlterEngine.setBustEndsAtWaist(endsAtWaist);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    for (const [mark, x, y] of [
      ["cfNeck", 0, 3.5], ["waistCenter", 0, 17.5], ["waistSide", 10, 17.5], ["armholePoint1", 10, 8.5], ["armholePoint5", 7.6, 6.6],
      ["apex", 4.5, 10.5], ["waistDartPoint", 4.5, 12], ["waistDartLeft", 4 - legsOff, 17.5], ["waistDartRight", 5 + legsOff, 17.5],
      // Only on the template with both darts.
      ["sideDartUpper", 10, 11], ["sideDartLower", 10, 12], ["sideDartPoint", 7, 11.2],
    ] as const) AlterEngine.updateBustHandle(mark, at(x, y));
    AlterEngine.settleBustMarks();
    AlterEngine.applyBustAdjust(amount, "in", direction);
  };

  for (const endsAtWaist of [true, false]) {
    it.each([["add", 2], ["remove", 0.5], ["remove", 1.5]] as const)(`alters every size, and none crosses itself (ends at the waist: ${endsAtWaist}, %s %s)`, (direction, amount) => {
      const front = endsAtWaist ? SHORT : FRONT;
      adjust({ cut: front, smaller: smaller(front) }, endsAtWaist, direction, amount);
      // Above where the side ends once it's turned, and below where a side dart sticks out.
      const sideAt = (l: paper.Path) => Math.max(...l.getIntersections(new scope.Path.Line({ from: at(-9, 14), to: at(30, 14), insert: false })).map((c: paper.CurveLocation) => c.point.x));
      const moved = (name: string, was: Points) => (sideAt(line(name)) - at(Math.max(...was.map(([x]) => x)), 0).x) / IN;
      for (const name of ["cut", "smaller"]) expect(crossings(name)).toBe(0);
      const sign = direction === "add" ? 1 : -1;
      expect(sign * moved("cut", front)).toBeGreaterThan(0.05);
      expect(moved("smaller", smaller(front))).toBeCloseTo(moved("cut", front), 0);
    });
  }

  const widthAt = (name: string, y: number) => {
    const xs = line(name).getIntersections(new scope.Path.Line({ from: at(-9, y), to: at(30, y), insert: false })).map((c: paper.CurveLocation) => c.point.x);
    return (Math.max(...xs) - Math.min(...xs)) / IN;
  };

  it.runIf(style === "waist_dart").each([["add", 0.5], ["add", 1], ["remove", 0.5], ["remove", 1]] as const)("changes every size by the amount at the bust (%s %s)", (direction, amount) => {
    adjust({ cut: FRONT, smaller: smaller(FRONT) }, false, direction, amount);
    const by = direction === "add" ? amount : -amount;
    expect(Math.abs(widthAt("cut", 10.5) - 10 - by)).toBeLessThan(0.15 * amount);
    expect(Math.abs(widthAt("smaller", 10.5) - 8.5 - by)).toBeLessThan(0.15 * amount + 0.1);
  });

  it.runIf(style === "waist_dart").each([[true, 1], [true, 1.5], [false, 1], [false, 1.5]] as const)("shuts the dart and keeps the waist's size when more is taken in than it was (ends at the waist: %s, %s)", (endsAtWaist, amount) => {
    adjust({ cut: endsAtWaist ? SHORT : FRONT }, endsAtWaist, "remove", amount);
    const t = AlterEngine.alterState.bustTemplate!;
    const { waistDartLeft: left, waistDartRight: right } = t.extraPoints!;
    expect(crossings("cut")).toBe(0);
    expect(left.getDistance(right)).toBeLessThan(1);
    expect(Math.abs((t.waistCenter.getDistance(left) + right.getDistance(t.waistSide)) / IN - 9)).toBeLessThan(0.1);
  });

  it("sews a waist seam back together when more is taken in than the dart was", () => {
    adjust({ cut: SHORT }, true, "remove", 1.5);
    // From the side to the centre, the waist only ever goes one way.
    const waist = line("cut").segments.map((s) => s.point).filter((p) => p.y > at(0, 17).y).sort((a, b) => a.x - b.x);
    const order = line("cut").segments.map((s) => s.point).filter((p) => p.y > at(0, 17).y);
    expect([waist.map(String), waist.map(String).reverse()]).toContainEqual(order.map(String));
    // And there's no dart left to draw there.
    AlterEngine.commitAlteration();
    expect(scope.project.getItems({ match: (i: paper.Item) => i.data?.dartType === "waist" })).toHaveLength(0);
  });

  it.each(["waistDartLeft", "waistDartRight", "waistDartPoint"])("leaves the dart as it is when its mark's picked up and put back (%s)", (mark) => {
    adjust({ cut: FRONT }, false, "add", 0.125);
    const marks = () => AlterEngine.alterState.bustTemplate!.extraPoints!;
    const was = ["waistDartLeft", "waistDartRight", "waistDartPoint"].map((key) => marks()[key].clone());
    for (let i = 0; i < 8; i++) AlterEngine.updateBustHandle(mark, marks()[mark].clone());
    ["waistDartLeft", "waistDartRight", "waistDartPoint"].forEach((key, i) => expect(marks()[key].getDistance(was[i])).toBeLessThan(0.5));
  });

  it("moves the dart on every size that has it as a notch", () => {
    const notched = (points: Points, y: number): Points => [...points.slice(0, -1), [5, y], [4.5, 12], [4, y], points.at(-1)!];
    adjust({ cut: notched(SHORT, 17.5), smaller: notched(smaller(SHORT), 17.1) }, true, "add", 1);
    const tip = AlterEngine.alterState.bustTemplate!.extraPoints!.waistDartPoint;
    for (const name of ["cut", "smaller"]) {
      expect(Math.min(...line(name).segments.map((seg) => seg.point.getDistance(tip)))).toBeLessThan(1);
      expect(crossings(name)).toBe(0);
    }
  });

  // How long the waist sews up, in inches: along the line from each end to its leg, whether the dart's a notch or only marked.
  const sewnWaist = (name: string) => {
    const path = line(name);
    const along = (from: paper.Segment, way: "next" | "previous") => {
      let [length, seg] = [0, from];
      const isLeg = (s: paper.Segment) => s !== from && s.point.getDistance(legs[way === "next" ? 0 : 1]) < 0.5;
      while (!isLeg(seg) && length < path.length) {
        length += (way === "next" ? seg.curve : seg.previous.curve).length;
        seg = seg[way];
      }
      return length / IN;
    };
    const t = AlterEngine.alterState.bustTemplate!;
    const nearest = (pt: paper.Point) => path.segments.reduce((best, seg) => (seg.point.getDistance(pt) < best.point.getDistance(pt) ? seg : best));
    // The outline's drawn from the side to the centre along the waist.
    const legs = [t.extraPoints!.waistDartRight, t.extraPoints!.waistDartLeft].map((pt) => nearest(pt).point);
    return along(nearest(t.waistSide), "next") + along(nearest(t.waistCenter), "previous");
  };

  const WAISTS = { straight: 17.5, curved: 17.8 };
  it.each((["straight", "curved"] as const).flatMap((shape) => [true, false].flatMap((notch) => ([["add", 0.5], ["add", 2], ["remove", 0.5], ["remove", 1.5]] as const).map((by) => [shape, notch, ...by] as const))))("keeps the waist the same length (%s, a notch: %s, %s %s)", (shape, notch, direction, amount) => {
    const points: Points = [...SHORT.slice(0, -1), [7.5, WAISTS[shape]], [5, 17.5], ...(notch ? [[4.5, 12] as [number, number]] : []), [4, 17.5], [2, WAISTS[shape]], [0, 17.5]];
    const curve = () => {
      for (const seg of shape === "curved" ? line0().segments.filter((s) => s.point.y > at(0, 17.6).y) : []) [seg.handleIn, seg.handleOut] = [new paper.Point(60, 0), new paper.Point(-60, 0)];
    };
    const line0 = () => scope.project.getItem({ match: (i: paper.Item) => i.data?.called === "cut" }) as paper.Path;
    adjust({ cut: points }, true, "add", 0, curve);
    const was = sewnWaist("cut");
    AlterEngine.applyBustAdjust(amount, "in", direction);
    expect(was).toBeGreaterThan(8.9);
    expect(Math.abs(sewnWaist("cut") - was)).toBeLessThan(0.02);
    expect(crossings("cut")).toBe(0);
  });

  it("keeps every size's waist the same length", () => {
    const notched = (points: Points, y: number): Points => [...points.slice(0, -1), [5, y], [4.5, 12], [4, y], points.at(-1)!];
    adjust({ cut: notched(SHORT, 17.5), smaller: notched(smaller(SHORT), 17.1) }, true, "add", 2);
    const { segments } = line("smaller");
    const tip = segments.reduce((best, seg) => (seg.point.getDistance(at(6, 12)) < best.point.getDistance(at(6, 12)) ? seg : best));
    const sewn = tip.previous.point.getDistance(tip.previous.previous.point) + tip.next.point.getDistance(tip.next.next.point);
    expect(sewn / IN).toBeCloseTo(7.5, 1);
    expect(tip.previous.point.getDistance(tip.point)).toBeCloseTo(tip.next.point.getDistance(tip.point), 1);
  });

  it.each([-0.03, 0.03])("sews a shut dart together on every size where its marks are a little off its corners (%s in)", (off) => {
    const notched = (points: Points, y: number): Points => [...points.slice(0, -1), [5, y], [4.5, 12], [4, y], points.at(-1)!];
    adjust({ cut: notched(SHORT, 17.5), smaller: notched(smaller(SHORT), 17.1) }, true, "remove", 1.5, () => {}, off);
    for (const name of ["cut", "smaller"]) {
      expect(crossings(name)).toBe(0);
      // Nothing's left of the notch: the piece goes all the way across there.
      const across = new scope.Path.Line({ from: at(-9, 16), to: at(30, 16), insert: false });
      expect(line(name).getIntersections(across)).toHaveLength(2);
    }
  });

  if (style === "waist_darted") {
    it.each([true, false])("puts the side dart on every size, and moves the side out below it (ends at the waist: %s)", (endsAtWaist) => {
      const front = endsAtWaist ? SHORT : FRONT;
      adjust({ cut: front, smaller: smaller(front) }, endsAtWaist, "add", 1);
      const { sideDartUpper: upper, sideDartLower: lower } = AlterEngine.alterState.bustTemplate!.extraPoints!;
      const has = (name: string, pt: paper.Point, within: number) => line(name).segments.some((seg) => seg.point.getDistance(pt) < within);
      expect(has("cut", upper, 0.1) && has("cut", lower, 0.1)).toBe(true);
      const over = new paper.Point(-1.5 * IN, 0);
      expect(has("smaller", upper.add(over), IN * 0.6) && has("smaller", lower.add(over), IN / 2)).toBe(true);
      for (const [name, was] of [["cut", 10], ["smaller", 8.5]] as const) expect((line(name).getNearestPoint(at(was + 1, 16)).x - at(was, 0).x) / IN).toBeCloseTo(1, 1);
    });
  }

  it.runIf(style === "waist_darted").each([true, false])("takes the waist in by no more than the waist dart was (ends at the waist: %s)", (endsAtWaist) => {
    adjust({ cut: endsAtWaist ? SHORT : FRONT }, endsAtWaist, "remove", 1.5);
    const t = AlterEngine.alterState.bustTemplate!;
    expect((t.waistSide.x - t.waistCenter.x) / IN).toBeCloseTo(9, 1);
    expect(crossings("cut")).toBe(0);
  });

  it("turns what's on the side with it, and leaves a mark beside the dart", () => {
    const more = () => {
      new scope.Group({ children: [draw("notch", [[8.8, 7.55], [8.6, 7.8]], false)], data: { isNotch: true } });
      draw("button", [[4.55, 14], [4.7, 14]], false);
    };
    const angle = () => line("notch").lastSegment.point.subtract(line("notch").firstSegment.point).angle;
    adjust({ cut: FRONT }, false, "add", 0, more);
    const was = angle();
    AlterEngine.applyBustAdjust(1, "in", "add");
    expect(Math.abs(angle() - was)).toBeGreaterThan(1);
    expect(line("button")).toBeTruthy();
  });
});

describe("bust adjustment: the pattern's own waist dart", () => {
  type Points = [number, number][];
  const FRONT: Points = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17]];
  const marks = () => AlterEngine.alterState.bustTemplate!.extraPoints!;
  const dart = () => marks().waistDartLeft.getDistance(marks().waistDartRight) / IN;
  const sewn = () => {
    const t = AlterEngine.alterState.bustTemplate!;
    return (t.waistCenter.getDistance(marks().waistDartLeft) + t.waistSide.getDistance(marks().waistDartRight)) / IN;
  };
  /** Every mark's put on the piece but the waist dart's. `half` is half of how wide the pattern's dart is. */
  const start = (style: "waist_dart" | "waist_darted", half: number, flipped = false) => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2000));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const layer = new scope.Layer({ name: "Front" });
    layer.activate();
    const on = (x: number, y: number) => at(flipped ? 10 - x : x, y);
    const notch: Points = half ? [[3.5 + half, 17], [3.5, 11.5], [3.5 - half, 17]] : [];
    new scope.Path({ segments: [...FRONT, ...notch, [0, 17] as [number, number]].map(([x, y]) => on(x, y)), closed: true, strokeColor: "black" });
    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType(style);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    const places = { waistCenter: [0, 17], cfNeck: [0, 3.5], waistSide: [10, 17], armholePoint1: [10, 8.5], armholePoint5: [7.6, 6.6], apex: [3.75, 10] } as const;
    for (const [name, [x, y]] of Object.entries(places)) AlterEngine.updateBustHandle(name, on(x, y));
    AlterEngine.settleBustMarks();
    return on;
  };

  it.each((["waist_dart", "waist_darted"] as const).flatMap((style) => [0.1, 0.25, 0.5].flatMap((half) => [false, true].map((flipped) => [style, half, flipped] as const))))("gets the marks (%s, half as wide as %s in, flipped: %s)", (style, half, flipped) => {
    const on = start(style, half, flipped);
    expect(dart()).toBeCloseTo(half * 2, 2);
    expect(marks().waistDartPoint.getDistance(on(3.5, 11.5))).toBeLessThan(1);
    AlterEngine.applyBustAdjust(0.125, "in", "add");
    expect(dart() - half * 2).toBeLessThan(0.4);
    expect(sewn()).toBeCloseTo(10 - half * 2, 1);
  });

  it.each(["waist_dart", "waist_darted"] as const)("adds only what it opens where there's none (%s), and the same when it's opened again", (style) => {
    start(style, 0);
    const template = dart();
    AlterEngine.applyBustAdjust(0.125, "in", "add");
    const now = dart();
    expect(now).toBeGreaterThan(0.1);
    expect(now).toBeLessThan(0.4);
    expect(sewn()).toBeCloseTo(10, 1);
    AlterEngine.applyBustAdjust(0, "in", "add");
    expect(dart()).toBeCloseTo(template, 2);
    AlterEngine.applyBustAdjust(0.125, "in", "add");
    AlterEngine.commitAlteration();
    Engine.settings.activeLayerName = "Front (Altered)";
    AlterEngine.startBustAdjustment();
    expect(dart()).toBeCloseTo(now, 2);
  });

  it("leaves the marks where they're put by hand", () => {
    start("waist_dart", 0.25);
    AlterEngine.updateBustHandle("waistDartRight", at(5, 17));
    AlterEngine.settleBustMarks();
    expect(marks().waistDartRight.getDistance(at(5, 17))).toBeLessThan(0.5);
  });
});

/** A front whose armhole mark is only a little above the bust point, so the side has to turn a long way. */
describe("bust adjustment with a waist dart: an armhole mark low down", () => {
  const OUTLINE: [number, number][] = [[0, 4], [3.5, 3.2], [5, 1.8], [10.2, 3], [8.35, 7.41], [11, 9.1], [10.75, 18.2], [5.95, 18.25], [5.25, 10.1], [4.48, 18.25], [0, 18.1]];
  const MARKS = { cfNeck: [0, 4], waistCenter: [0, 18.1], waistSide: [10.75, 18.2], armholePoint1: [11, 9.1], armholePoint5: [8.35, 7.41], apex: [5.18, 8.94] } as const;
  let layer: paper.Layer;
  const start = (amount: number, direction: "add" | "remove" = "add", outline = OUTLINE, place = () => {}) => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2400));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    layer = new scope.Layer({ name: "Front" });
    layer.activate();
    new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black" });
    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("waist_dart");
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    for (const [name, [x, y]] of Object.entries(MARKS)) AlterEngine.updateBustHandle(name, at(x, y));
    place();
    AlterEngine.settleBustMarks();
    AlterEngine.applyBustAdjust(amount, "in", direction);
    const marks = AlterEngine.alterState.bustTemplate!.extraPoints!;
    const piece = scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
    const line = piece.getItem({ class: scope.Path, match: (i: paper.Item) => !i.data?.isHelper && (i as paper.Path).closed }) as paper.Path;
    const labels = AlterEngine.alterState.helperGroup!.getItems({ class: scope.PointText }) as paper.PointText[];
    return {
      dart: marks.waistDartLeft.getDistance(marks.waistDartRight) / IN,
      // The side's furthest out just below the underarm, level with the bust or near it.
      bust: (line.bounds.right - at(0, 0).x) / IN,
      waist: labels.map((l) => l.content).find((text) => text.startsWith("Waist:")),
    };
  };

  it.each([["add", 0.125], ["add", 0.5], ["add", 1], ["remove", 0.125], ["remove", 0.5]] as const)("changes the dart and the bust by the amount, and not the waist (%s %s)", (direction, amount) => {
    const was = start(0);
    const now = start(amount, direction);
    const by = direction === "add" ? amount : -amount;
    expect(Math.abs(now.dart - was.dart - by)).toBeLessThan(0.05);
    expect(Math.abs(now.bust - was.bust - by)).toBeLessThan(0.02 + 0.15 * amount);
    expect(now.waist).toBe(was.waist);
  });

  it("doesn't take the template's dart off the waist of a front with none when one of its marks is moved", () => {
    const plain = OUTLINE.filter(([x, y]) => !(x > 4 && x < 6 && y > 9));
    const { dart } = start(0.125, "add", plain, () => AlterEngine.updateBustHandle("waistDartRight", AlterEngine.alterState.bustTemplate!.extraPoints!.waistDartRight.add([10, 0])));
    expect(Math.abs(dart - 0.125)).toBeLessThan(0.05);
  });
});
