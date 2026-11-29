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
    Engine.resetHistory("Opened");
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

  it("turns the side out by the amount, keeps the side seam's length, and puts what's added into the waist dart", () => {
    const base = AlterEngine.alterState.baseBustTemplate!;
    const baseSide = base.armscyeSide.getDistance(base.waistSide);
    const baseWaist = base.waistCenter.getDistance(base.waistSide);
    const baseDart = base.extraPoints!.waistDartLeft.getDistance(base.extraPoints!.waistDartRight);

    AlterEngine.applyBustAdjust(1, "in", "add");
    const t = AlterEngine.alterState.bustTemplate!;
    const out = t.waistSide.subtract(base.waistSide).dot(base.waistSide.subtract(base.waistCenter).normalize());
    expect(out).toBeGreaterThan(0.9 * IN);
    expect(out).toBeLessThan(1.1 * IN);
    expect(t.armscyeSide.getDistance(t.waistSide)).toBeCloseTo(baseSide, 0);

    // The waist sews up the same size: the dart takes up all of what was added.
    const waist = t.waistCenter.getDistance(t.waistSide);
    const dart = t.extraPoints!.waistDartLeft.getDistance(t.extraPoints!.waistDartRight);
    expect(dart).toBeGreaterThan(baseDart + 0.8 * IN);
    expect(waist - dart).toBeCloseTo(baseWaist - baseDart, -1);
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
    AlterEngine.commitBustAlteration();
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
    Engine.resetHistory("Opened");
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
    const baseWaistChord = base.waistSide.subtract(base.waistCenter);
    const baseDartSep = base.extraPoints!.waistDartLeft.getDistance(base.extraPoints!.waistDartRight);
    const baseSewn =
      base.waistCenter.getDistance(base.extraPoints!.waistDartLeft) +
      base.extraPoints!.waistDartRight.getDistance(base.waistSide);
    const baseNormal = new paper.Point(-baseWaistChord.y, baseWaistChord.x).normalize();
    const normalSign = baseNormal.dot(base.waistCenter.subtract(base.apex)) >= 0 ? 1 : -1;
    const baseLeftPerp = base.extraPoints!.waistDartLeft.subtract(base.waistCenter).dot(baseNormal) * normalSign;

    AlterEngine.applyBustAdjust(1, "in", "add");
    const after = AlterEngine.alterState.bustTemplate!;
    // FBA spreads horizontally along uSide (perpendicular to CF) and drops waistCenter straight down CF.
    expect(after.waistCenter.x).toBeCloseTo(base.waistCenter.x, 2);
    expect(after.waistCenter.y).toBeGreaterThan(base.waistCenter.y);
    expect(after.apex.x - base.apex.x).toBeCloseTo(1 * IN, 1);
    expect(after.apex.y).toBeCloseTo(base.apex.y, 1);

    // Dart widens and preserves its legs' offset below the waist chord.
    const afterDartSep = after.extraPoints!.waistDartLeft.getDistance(after.extraPoints!.waistDartRight);
    expect(afterDartSep).toBeGreaterThan(baseDartSep + 0.8 * IN);
    const afterChord = after.waistSide.subtract(after.waistCenter);
    const afterNormal = new paper.Point(-afterChord.y, afterChord.x).normalize();
    const afterSign = afterNormal.dot(after.waistCenter.subtract(after.apex)) >= 0 ? 1 : -1;
    const afterLeftPerp = after.extraPoints!.waistDartLeft.subtract(after.waistCenter).dot(afterNormal) * afterSign;
    expect(afterLeftPerp).toBeGreaterThan(baseLeftPerp - 5);
    expect(afterLeftPerp).toBeLessThan(baseLeftPerp + 15);
    const afterSewn =
      after.waistCenter.getDistance(after.extraPoints!.waistDartLeft) +
      after.extraPoints!.waistDartRight.getDistance(after.waistSide);
    expect(afterSewn).toBeCloseTo(baseSewn, -1);
  });

  it("keeps the curved waist hem solid when bustEndsAtWaist is enabled, commits cleanly, and reopens with state", () => {
    placeCurvedMarks();
    AlterEngine.setBustEndsAtWaist(true);

    const waistHem = AlterEngine.alterState.lowerSectionItems.find((i) => i.data?.isWaistHem) as paper.Path | undefined;
    expect(waistHem).toBeDefined();
    expect(waistHem!.opacity).toBe(1);
    expect(waistHem!.dashArray).toEqual([]);

    AlterEngine.applyBustAdjust(1, "in", "add");
    AlterEngine.commitBustAlteration();

    const alteredLayer = scope.project.layers.find((l) => l.name === "CurvedBodice (Altered)");
    expect(alteredLayer).toBeDefined();
    expect(alteredLayer!.data?.alterationRecord?.bustEndsAtWaist).toBe(true);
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
    Engine.resetHistory("Opened");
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
    AlterEngine.commitBustAlteration();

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
    AlterEngine.commitBustAlteration();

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
    Engine.resetHistory("Opened");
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
      AlterEngine.commitBustAlteration();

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
    AlterEngine.commitBustAlteration();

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
    Engine.resetHistory("Opened");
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
    Engine.resetHistory("Opened");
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
