import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { deleteForTool } from "../delete";

describe("Adding a seam", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const layerNamed = (name: string) => scope.project.layers.find((l) => l.name === name);
  /** The cutting line of a piece: its biggest closed outline. */
  const outlineOf = (layer: paper.Layer) =>
    (layer.getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isNotch && !i.parent?.data?.isNotch }) as paper.Path[])
      .sort((a, b) => b.bounds.area - a.bounds.area)[0];
  const notchesOf = (layer: paper.Layer) => layer.getItems({ match: (i: paper.Item) => i.className === "Group" && !!i.data?.isNotch });

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Skirt" });
    piece.activate();
    Engine.settings.activeLayerName = "Skirt";
    // 200 wide, 300 tall; the line starts level across the middle of the screen (y = 300).
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: piece });
    new scope.PointText({ point: [200, 150], content: "Skirt front", parent: piece });
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    // Nothing left for a later frame to draw (the test canvas can't draw curves).
    scope.project.clear();
  });

  it("starts with a straight line across the piece, and splits it into two pieces with seam allowance and notches", () => {
    AlterEngine.startAlteration("add_seam");
    expect(alter.mode).toBe("add_seam");
    expect(Engine.settings.activeTool).toBe("alter");
    expect(alter.seamPoints).toHaveLength(2);
    expect(alter.seamPoints[0].point.y).toBeCloseTo(300);
    expect(AlterEngine.seamSplitsPiece()).toBe(true);

    const sa = alter.bustSeamAllowancePx;
    expect(sa).toBeCloseTo((5 / 8) * 96);
    AlterEngine.commitAlteration();
    expect(alter.mode).toBe("none");

    // The piece as it was is kept, hidden; the two new pieces show, one above the other in the list.
    expect(layerNamed("Skirt")?.visible).toBe(false);
    const top = layerNamed("Skirt part 1")!;
    const bottom = layerNamed("Skirt part 2")!;
    expect(top.visible && bottom.visible).toBe(true);
    expect(bottom.index).toBe(top.index + 1);

    // Each reaches the seam allowance past the seam: 200 + SA tall above it, 100 + SA below.
    const heights = [outlineOf(top), outlineOf(bottom)].map((o) => o.bounds.height).sort((a, b) => a - b);
    expect(heights[0]).toBeCloseTo(100 + sa, 0);
    expect(heights[1]).toBeCloseTo(200 + sa, 0);
    // Moved apart so they don't overlap.
    expect(Engine.getLayerContentBounds(top)!.intersects(Engine.getLayerContentBounds(bottom)!)).toBe(false);

    // A short seam gets one notch on each piece, and both show the seam line, dashed.
    expect(notchesOf(top)).toHaveLength(1);
    expect(notchesOf(bottom)).toHaveLength(1);
    for (const part of [top, bottom]) {
      const seamLine = part.getItems({ match: (i: paper.Item) => !!i.data?.isSeamLine })[0] as paper.Path;
      expect(seamLine.length).toBeCloseTo(200, 0);
      expect(seamLine.dashArray.length).toBeGreaterThan(0);
      // The tints were only for while the seam was being placed.
      expect(outlineOf(part).fillColor).toBeNull();
    }
    // The text goes with the piece it's on.
    expect(top.getItems({ class: scope.PointText }).length + bottom.getItems({ class: scope.PointText }).length).toBe(1);

    const record = top.data.alterationRecord;
    expect(record.type).toBe("add_seam");
    expect(record.parts).toEqual(["Skirt part 1", "Skirt part 2"]);
    expect(bottom.data.alterationRecord.originalLayerName).toBe("Skirt");
  });

  it("shapes the line: points added, moved, bent between and deleted", () => {
    AlterEngine.startAlteration("add_seam");

    // Selecting the line adds a point there, picked.
    AlterEngine.addSeamPoint(new scope.Point(200, 300));
    expect(alter.seamPoints).toHaveLength(3);
    expect(alter.selectedSeamPoint).toBe(1);
    expect(AlterEngine.seamHitAt(new scope.Point(201, 301), 10)).toEqual({ kind: "point", index: 1 });
    expect(AlterEngine.seamHitAt(new scope.Point(150, 302), 10)).toEqual({ kind: "line", curve: 0 });
    expect(AlterEngine.seamHitAt(new scope.Point(150, 350), 10)).toBeNull();

    AlterEngine.moveSeamPoint(1, new scope.Point(200, 250));
    expect(alter.seamPoints[1].point.y).toBe(250);

    // Dragging the line between two points bends it through the pointer.
    AlterEngine.bendSeamThrough(0, new scope.Point(150, 320));
    expect(alter.seamPoints[0].handleOut.isZero()).toBe(false);
    expect(alter.seamPoints[1].handleIn.isZero()).toBe(false);
    expect(AlterEngine.seamSplitsPiece()).toBe(true);

    // Delete takes the picked point out; the ends stay.
    AlterEngine.selectSeamPoint(1);
    expect(AlterEngine.canRemoveSeamPoint()).toBe(true);
    expect(deleteForTool()).toBe(true);
    expect(alter.seamPoints).toHaveLength(2);
    AlterEngine.selectSeamPoint(0);
    expect(AlterEngine.canRemoveSeamPoint()).toBe(false);
  });

  it("curves smoothly through a point added to the line, as it's moved", () => {
    AlterEngine.startAlteration("add_seam");
    AlterEngine.addSeamPoint(new scope.Point(400, 300));
    const mid = alter.seamPoints[1];
    expect(mid.smooth).toBe(true);
    AlterEngine.moveSeamPoint(1, new scope.Point(400, 200));
    // Its handles line up (no corner), and lie along the line from one end to the other.
    expect(mid.handleIn.isZero()).toBe(false);
    expect(Math.abs(mid.handleIn.normalize().dot(mid.handleOut.normalize()) + 1)).toBeLessThan(1e-6);
    expect(Math.abs(mid.handleOut.y)).toBeLessThan(1e-6);
    // The ends stay corners.
    expect(alter.seamPoints[0].handleOut.isZero()).toBe(true);
    // Bending the line beside it keeps it smooth.
    AlterEngine.bendSeamThrough(0, new scope.Point(250, 320));
    const bent = alter.seamPoints[1];
    expect(Math.abs(bent.handleIn.normalize().dot(bent.handleOut.normalize()) + 1)).toBeLessThan(1e-6);
  });

  it("moves the new pieces fully clear of each other, even with a slanted, curved seam", () => {
    AlterEngine.startAlteration("add_seam");
    AlterEngine.moveSeamPoint(0, new scope.Point(60, 120));
    AlterEngine.moveSeamPoint(1, new scope.Point(340, 380));
    AlterEngine.addSeamPoint(alter.seamPoints[0].point.add(alter.seamPoints[1].point).divide(2));
    AlterEngine.moveSeamPoint(1, new scope.Point(240, 200));
    AlterEngine.commitAlteration();
    const [a, b] = ["Skirt part 1", "Skirt part 2"].map((n) => outlineOf(layerNamed(n)!));
    expect(a.getIntersections(b)).toHaveLength(0);
    expect(a.contains(b.interiorPoint) || b.contains(a.interiorPoint)).toBe(false);
  });

  it("splits along a curved seam, with a single and a double notch on a long one", () => {
    // A taller piece, so the seam down it is long.
    scope.project.clear();
    const piece = new scope.Layer({ name: "Bodice" });
    piece.activate();
    Engine.settings.activeLayerName = "Bodice";
    new scope.Path.Rectangle({ point: [100, 0], size: [600, 300], strokeColor: "black", parent: piece });

    AlterEngine.startAlteration("add_seam");
    alter.seamPoints = [
      { point: new scope.Point(50, 150), handleIn: new scope.Point(0, 0), handleOut: new scope.Point(0, 0) },
      { point: new scope.Point(750, 150), handleIn: new scope.Point(0, 0), handleOut: new scope.Point(0, 0) },
    ];
    AlterEngine.bendSeamThrough(0, new scope.Point(400, 220));
    expect(AlterEngine.seamSplitsPiece()).toBe(true);
    AlterEngine.commitAlteration();

    const parts = ["Bodice part 1", "Bodice part 2"].map((n) => layerNamed(n)!);
    for (const part of parts) {
      const notches = notchesOf(part);
      expect(notches.map((n) => Engine.notchCount(n)).sort()).toEqual([1, 2]);
      // The new edge follows the curve.
      expect(outlineOf(part).segments.some((s) => !s.handleIn.isZero() || !s.handleOut.isZero())).toBe(true);
    }
  });

  it("can't be applied until the line crosses the piece", () => {
    AlterEngine.startAlteration("add_seam");
    AlterEngine.moveSeamPoint(0, new scope.Point(400, 50));
    AlterEngine.moveSeamPoint(1, new scope.Point(700, 50));
    expect(AlterEngine.seamSplitsPiece()).toBe(false);
    AlterEngine.commitAlteration();
    expect(alter.mode).toBe("add_seam");
    expect(layerNamed("Skirt part 1")).toBeUndefined();
  });

  it("is changed or undone from either piece, both going together", () => {
    AlterEngine.startAlteration("add_seam");
    AlterEngine.moveSeamPoint(1, new scope.Point(720, 250));
    const saved = alter.seamPoints.map((p) => p.point.clone());
    AlterEngine.commitAlteration();

    // Changing it brings back the line as it was, on the piece as it was.
    AlterEngine.reopenAlteration(layerNamed("Skirt part 2"));
    expect(alter.mode).toBe("add_seam");
    expect(layerNamed("Skirt part 1")).toBeUndefined();
    expect(layerNamed("Skirt part 2")).toBeUndefined();
    expect(alter.seamPoints.map((p) => p.point)).toEqual(saved);
    AlterEngine.commitAlteration();

    AlterEngine.revertAlteration(layerNamed("Skirt part 1"));
    expect(layerNamed("Skirt part 1")).toBeUndefined();
    expect(layerNamed("Skirt part 2")).toBeUndefined();
    expect(layerNamed("Skirt")?.visible).toBe(true);
  });
});

describe("Where a bodice's centre front is", () => {
  let scope: paper.PaperScope;
  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
  });

  it("is on the side of the longest straight line", () => {
    const layer = new scope.Layer();
    // Straight up the right, curved on the left.
    new scope.Path({
      segments: [[300, 100], [300, 500], [100, 500], [[60, 300], [0, 100], [0, -100]], [100, 100]],
      closed: true,
      strokeColor: "black",
    });
    expect(AlterEngine.findCentreFrontSide(layer)).toBe("right");
  });

  it("is up or down when a level line is clearly the longest", () => {
    const layer = new scope.Layer();
    new scope.Path({
      segments: [[100, 100], [600, 100], [[560, 250], [0, -60], [0, 60]], [[140, 250], [0, 60], [0, -60]]],
      closed: true,
      strokeColor: "black",
    });
    expect(AlterEngine.findCentreFrontSide(layer)).toBe("top");
  });

  it("puts the bust template big in the middle, with the toolbar, rail and drawer over the screen", () => {
    const piece = new scope.Layer({ name: "Bodice" });
    piece.activate();
    Engine.settings.activeLayerName = "Bodice";
    // A small piece with one short straight line.
    new scope.Path({ segments: [[380, 280], [400, 280], [[410, 300], [0, -10], [0, 10]], [[390, 310], [10, 0], [-10, 0]]], closed: true, strokeColor: "black", parent: piece });
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    (scope.view.element as HTMLCanvasElement).getBoundingClientRect = () => rect(0, 0, 800, 600);
    const overlays = [
      ["app-rail", rect(0, 0, 64, 600)],
      // The toolbar along the top: narrower than the screen, but it takes the top, not a side.
      ["edit-panel-strip", rect(76, 8, 460, 48)],
      ["edit-drawer-slot", rect(492, 64, 300, 528)],
    ].map(([cls, r]) => {
      const el = document.createElement("div");
      el.className = cls as string;
      el.getBoundingClientRect = () => r as DOMRect;
      document.body.appendChild(el);
      return el;
    });
    try {
      AlterEngine.startBustAdjustment();
      const t = AlterEngine.alterState.bustTemplate!;
      // Most of the screen's height, and all of it on screen.
      expect(t.waistCenter.y - t.shoulderPoint.y).toBeGreaterThan(600 * 0.6);
      for (const p of [t.shoulderPoint, t.neckPoint, t.waistCenter, t.waistSide, t.armholePoint1]) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(800);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(600);
      }
    } finally {
      AlterEngine.cancelAlteration();
      overlays.forEach((el) => el.remove());
      scope.project.clear();
    }
  });

  it("leaves the piece alone until the template is on it, in every style", () => {
    const piece = new scope.Layer({ name: "Bodice" });
    piece.activate();
    Engine.settings.activeLayerName = "Bodice";
    const outline = new scope.Path.Rectangle({ point: [380, 280], size: [40, 40], strokeColor: "black", parent: piece });
    const before = outline.segments.map((s) => s.point.clone());
    try {
      AlterEngine.startBustAdjustment();
      for (const style of ["darted", "waist_darted", "princess", "dartless"] as const) {
        AlterEngine.setBustPatternType(style);
        const altered = scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
        const paths = altered.getItems({ class: scope.Path, match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper }) as paper.Path[];
        const points = paths.flatMap((p) => p.segments.map((s) => s.point));
        // Nothing of the piece reaches out to the template's points.
        for (const pt of points) expect(pt.getDistance(new scope.Point(400, 300))).toBeLessThan(40);
        expect(points.length).toBeGreaterThanOrEqual(before.length);
      }
    } finally {
      AlterEngine.cancelAlteration();
      scope.project.clear();
    }
  });

  it("shapes the template like a bodice front: neckline, shoulder and armhole in proportion", () => {
    new scope.Layer({ name: "Bodice" }).activate();
    Engine.settings.activeLayerName = "Bodice";
    new scope.Path.Rectangle({ point: [380, 280], size: [40, 40], strokeColor: "black" });
    try {
      AlterEngine.startBustAdjustment();
      const t = AlterEngine.alterState.bustTemplate!;
      const width = t.waistSide.x - t.waistCenter.x;
      const height = t.waistCenter.y - t.shoulderPoint.y;
      // Narrower than it's tall, and the neckline landmark nearer the centre front than the shoulder's.
      expect(width / height).toBeGreaterThan(0.5);
      expect(width / height).toBeLessThan(0.75);
      expect(t.neckPoint.x - t.waistCenter.x).toBeLessThan(t.shoulderPoint.x - t.waistCenter.x);
      // Underarm about halfway down; the bust point a bit below that, nearer the centre front.
      const underarm = (t.armholePoint1.y - t.shoulderPoint.y) / height;
      expect(underarm).toBeGreaterThan(0.4);
      expect(underarm).toBeLessThan(0.55);
      expect(t.apex.y).toBeGreaterThan(t.armholePoint1.y);
      expect(t.apex.x - t.waistCenter.x).toBeLessThan(width / 2);
    } finally {
      AlterEngine.cancelAlteration();
      scope.project.clear();
    }
  });

  it("shows the template wherever the piece is, upright or on its side", () => {
    for (const [name, segments] of [
      // Below where the template's waist goes.
      ["Low", [[100, 560], [160, 560], [160, 590], [100, 590]]],
      // Wide, with a long level top: the template goes on its side.
      ["Wide", [[0, 0], [700, 0], [[650, 200], [0, -60], [0, 60]], [[50, 200], [0, 60], [0, -60]]]],
    ] as const) {
      const piece = new scope.Layer({ name });
      piece.activate();
      Engine.settings.activeLayerName = name;
      new scope.Path({ segments: segments as never, closed: true, strokeColor: "black", parent: piece });
      try {
        AlterEngine.startBustAdjustment();
        expect(AlterEngine.alterState.helperGroup?.children.some((c) => c.data?.isBlockOverlay)).toBe(true);
      } finally {
        AlterEngine.cancelAlteration();
        scope.project.clear();
      }
    }
  });

  it("shows a princess seam's side front, with the bust point by its panel seam", () => {
    new scope.Layer({ name: "Side front" }).activate();
    Engine.settings.activeLayerName = "Side front";
    new scope.Path.Rectangle({ point: [380, 280], size: [40, 40], strokeColor: "black" });
    try {
      AlterEngine.startBustAdjustment();
      AlterEngine.setBustPatternType("princess");
      const t = AlterEngine.alterState.bustTemplate!;
      const width = t.waistSide.x - t.waistCenter.x;
      // The armhole corner at the top, by the panel seam; the bust point near the panel seam.
      expect(t.armholePoint5.y).toBeLessThan(t.armholePoint1.y);
      expect(t.armholePoint5.x - t.waistCenter.x).toBeLessThan(width * 0.35);
      expect(t.apex.x - t.waistCenter.x).toBeLessThan(width * 0.25);
      // No neckline or shoulder to place.
      const handles = AlterEngine.alterState.helperGroup!.children.map((c) => c.data?.isBustHandle).filter(Boolean);
      expect(handles).not.toContain("neckPoint");
      expect(handles).not.toContain("shoulderPoint");
      expect(AlterEngine.alterState.helperGroup!.children.some((c) => c.data?.isBlockOverlay)).toBe(true);
      // Back to no darts: the whole bodice again.
      AlterEngine.setBustPatternType("dartless");
      expect(AlterEngine.alterState.bustTemplate!.neckPoint.y).toBeGreaterThan(0);
    } finally {
      AlterEngine.cancelAlteration();
      scope.project.clear();
    }
  });

  it("adjusts a princess seam's side front as the tutorial does: wider at the bust, the waist level", () => {
    new scope.Layer({ name: "Side front" }).activate();
    Engine.settings.activeLayerName = "Side front";
    // A side front: panel seam on the left curving out over the bust, armhole corner at the top.
    const outline = new scope.Path({
      segments: [[230, 100], [[300, 160], [-40, 0], [0, 0]], [400, 180], [400, 450], [190, 450], [[170, 280], [0, 60], [0, -60]]],
      closed: true,
      strokeColor: "black",
    });
    // About 11 in tall, as a real side front is.
    outline.scale(3, new scope.Point(0, 0));
    const before = outline.bounds.clone();
    try {
      AlterEngine.startBustAdjustment();
      AlterEngine.setBustPatternType("princess");
      const t = AlterEngine.alterState.bustTemplate!;
      // Put the template's points on the piece.
      for (const [name, x, y] of [["apex", 200, 270], ["armholePoint5", 232, 102], ["armscyeSide", 400, 180], ["waistCenter", 190, 450], ["waistSide", 400, 450]] as const) {
        AlterEngine.updateBustHandle(name, new scope.Point(x * 3, y * 3));
      }
      expect(t.apex.x).toBe(600);
      AlterEngine.applyBustAdjust(1, "in", "add");
      const altered = scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
      const shapes = altered.getItems({ match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper && (i.className === "Path" || i.className === "CompoundPath") }) as paper.PathItem[];
      const adjusted = shapes.sort((p, q) => q.bounds.area - p.bounds.area)[0];
      // About an inch wider at the bust, out past the panel seam; the side seam where it was.
      expect(before.left - adjusted.bounds.left).toBeGreaterThan(96 * 0.6);
      expect(adjusted.bounds.right).toBeCloseTo(before.right, 0);
      // One piece, its dart closed (the side seam no longer than it was), and gaps for the centre front.
      expect(adjusted.className === "Path" || (adjusted as paper.CompoundPath).children.length === 1).toBe(true);
      expect(adjusted.bounds.bottom).toBeCloseTo(before.bottom, 0);
      const gaps = AlterEngine.princessCentreFrontGaps()!;
      expect(gaps.gap2).toBeGreaterThan(1);
      expect(gaps.fromWaist).toBeGreaterThan(0);
      // None: the piece as it was.
      AlterEngine.applyBustAdjust(0, "in", "add");
      const again = (altered.getItems({ match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper && i.className === "Path" }) as paper.Path[]).sort((p, q) => q.bounds.area - p.bounds.area)[0];
      expect(again.bounds.left).toBeCloseTo(before.left, 0);
      AlterEngine.applyBustAdjust(1, "in", "add");
      const gapsNow = AlterEngine.princessCentreFrontGaps()!;
      AlterEngine.commitBustAlteration();
      expect(altered.data.alterationRecord.bustPatternType).toBe("princess");

      // Then the centre front: chosen, and lengthened by both gaps.
      const cf = new scope.Layer({ name: "Centre front" });
      new scope.Path.Rectangle({ point: [1500, 300], size: [450, 1050], strokeColor: "#000000", parent: cf });
      expect(AlterEngine.startCentreFrontStep()).toBe(true);
      expect(AlterEngine.alterState.mode).toBe("princess_centre_front");
      AlterEngine.chooseCentreFront(cf);
      const lengthened = scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
      const cfShape = (lengthened.getItems({ match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper && (i.className === "Path" || i.className === "CompoundPath") }) as paper.PathItem[])[0];
      expect(cfShape.bounds.height).toBeCloseTo(1050 + Math.max(0, gapsNow.gap1) + gapsNow.gap2, 0);
      expect(cfShape.bounds.bottom).toBeCloseTo(1350, 0);
      AlterEngine.commitAlteration();
      expect(lengthened.data.alterationRecord.type).toBe("princess_centre_front");
      expect(AlterEngine.centreFrontGaps()).toBeNull();
    } finally {
      AlterEngine.cancelAlteration();
      scope.project.clear();
    }
  });

  it("goes by a centre front label", () => {
    const layer = new scope.Layer();
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black" });
    new scope.PointText({ point: [280, 250], content: "Centre front" });
    expect(AlterEngine.findCentreFrontSide(layer)).toBe("right");
  });
});
