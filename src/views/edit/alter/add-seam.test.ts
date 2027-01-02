import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { deleteForTool } from "../delete";
import { stitchedSeam } from "./bust/seam-length";
import { outlineOf as findOutline } from "./dart-geometry";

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

    const sa = alter.seamAllowancePx;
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
    // The line starts just wider than the piece (80 to 332).
    AlterEngine.addSeamPoint(new scope.Point(200, 300));
    const mid = alter.seamPoints[1];
    expect(mid.smooth).toBe(true);
    AlterEngine.moveSeamPoint(1, new scope.Point(200, 200));
    // Its handles line up (no corner), and lie along the line from one end to the other.
    expect(mid.handleIn.isZero()).toBe(false);
    expect(Math.abs(mid.handleIn.normalize().dot(mid.handleOut.normalize()) + 1)).toBeLessThan(1e-6);
    expect(Math.abs(mid.handleOut.y)).toBeLessThan(1e-6);
    // The ends stay corners.
    expect(alter.seamPoints[0].handleOut.isZero()).toBe(true);
    // Bending the line beside it keeps it smooth.
    AlterEngine.bendSeamThrough(0, new scope.Point(140, 320));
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
    AlterEngine.commitAlteration({ again: true });

    AlterEngine.revertAlteration(layerNamed("Skirt part 1"));
    expect(layerNamed("Skirt part 1")).toBeUndefined();
    expect(layerNamed("Skirt part 2")).toBeUndefined();
    expect(layerNamed("Skirt")?.visible).toBe(true);
  });

  it("stays as it was when it's opened again and cancelled, with nothing new to undo", () => {
    AlterEngine.startAlteration("add_seam");
    AlterEngine.moveSeamPoint(1, new scope.Point(720, 250));
    AlterEngine.commitAlteration();
    const state = () => scope.project.layers.map((l) => [l.name, l.visible, l.bounds.toString()]);
    const before = state();
    AlterEngine.reopenAlteration(layerNamed("Skirt part 2"));
    AlterEngine.moveSeamPoint(1, new scope.Point(720, 300));
    AlterEngine.cancelAlteration();
    expect(state()).toEqual(before);
    Engine.snapshotProject();
    expect(Engine.commitHistory()).toBe(false);
    // Undone as before.
    AlterEngine.revertAlteration(layerNamed("Skirt part 1"));
    expect(layerNamed("Skirt part 2")).toBeUndefined();
    expect(layerNamed("Skirt")?.visible).toBe(true);
  });

  it("adds seam allowance to every size's outline, each staying in its size", () => {
    const piece = layerNamed("Skirt")!;
    Engine.settings.patternLayers = [
      { id: "small", name: "8", visible: true },
      { id: "large", name: "10", visible: false },
    ];
    outlineOf(piece).data = { layer: "small" };
    const large = new scope.Path.Rectangle({ point: [80, 80], size: [240, 340], strokeColor: "black", parent: piece });
    large.data = { layer: "large" };
    large.visible = false;
    AlterEngine.startAlteration("add_seam");
    const sa = alter.seamAllowancePx;
    AlterEngine.commitAlteration();
    for (const name of ["Skirt part 1", "Skirt part 2"]) {
      const part = layerNamed(name)!;
      const [small, big] = ["small", "large"].map((id) => part.getItems({ match: (i: paper.Item) => i.className === "Path" && i.data?.layer === id })[0] as paper.Path);
      expect(small.visible).toBe(true);
      expect(big.visible).toBe(false);
      // Each is its own part of the outline (above or below y = 300), and the allowance past it.
      const above = small.bounds.top < 200;
      expect(small.bounds.height).toBeCloseTo((above ? 200 : 100) + sa, 0);
      expect(big.bounds.height).toBeCloseTo((above ? 220 : 120) + sa, 0);
    }
  });

  it("splits a piece drawn as separate lines with small gaps at its corners", () => {
    const piece = new scope.Layer({ name: "Leg" });
    piece.activate();
    Engine.settings.activeLayerName = "Leg";
    // The same 200 by 300 shape as the skirt, but four lines that stop short of each corner.
    const sides: Array<[number, number, number, number]> = [
      [108, 100, 292, 100],
      [300, 108, 300, 392],
      [292, 400, 108, 400],
      [100, 392, 100, 108],
    ];
    for (const [x1, y1, x2, y2] of sides) {
      new scope.Path.Line({ from: [x1, y1], to: [x2, y2], strokeColor: "black", parent: piece });
    }
    AlterEngine.startAlteration("add_seam");
    expect(AlterEngine.seamSplitsPiece()).toBe(true);

    const sa = alter.seamAllowancePx;
    AlterEngine.commitAlteration();
    const top = layerNamed("Leg part 1")!;
    const bottom = layerNamed("Leg part 2")!;
    expect(top.visible && bottom.visible).toBe(true);
    // Each part has a closed outline reaching the seam allowance past the seam.
    const heights = [outlineOf(top), outlineOf(bottom)].map((o) => o.bounds.height).sort((a, b) => a - b);
    expect(heights[0]).toBeCloseTo(100 + sa, 0);
    expect(heights[1]).toBeCloseTo(200 + sa, 0);
    // The corners are carried on to where the lines cross, not cut off across the gaps.
    for (const part of [top, bottom]) expect(outlineOf(part).bounds.width).toBeCloseTo(200, 0);
  });

  /** A 200 by 300 leg drawn as four lines, in one size. */
  function drawnLeg(): paper.Layer {
    const piece = new scope.Layer({ name: "Leg" });
    piece.activate();
    Engine.settings.activeLayerName = "Leg";
    drawnBox(piece, [100, 100, 300, 400], "size-1");
    return piece;
  }
  function drawnBox(piece: paper.Layer, [left, top, right, bottom]: [number, number, number, number], size: string) {
    const corners = [[left, top], [right, top], [right, bottom], [left, bottom]];
    corners.forEach((from, i) => new scope.Path({ segments: [from, corners[(i + 1) % 4]], strokeColor: "black", data: { layer: size }, parent: piece }));
  }
  /** The size of what later alterations take for each part's cutting line, the shorter part first. */
  const foundOutlines = () =>
    ["Leg part 1", "Leg part 2"].map((name) => findOutline(layerNamed(name)!)!.bounds.size.round()).sort((a, b) => a.height - b.height).map((s) => [s.width, s.height]);

  it("splits a piece drawn as separate lines by those, not by a label's box the seam crosses", () => {
    new scope.Path.Rectangle({ point: [150, 280], size: [60, 40], strokeColor: "black", parent: drawnLeg() });
    AlterEngine.startAlteration("add_seam");
    const sa = alter.seamAllowancePx;
    AlterEngine.commitAlteration();
    expect(foundOutlines()).toEqual([[200, 100 + sa], [200, 200 + sa]]);
  });

  it("goes on using the line it cut, when another size's lines seem to go round a part", () => {
    const piece = drawnLeg();
    // A shorter, wider size, with a line just above the seam that closes it up there.
    drawnBox(piece, [65, 100, 335, 390], "size-2");
    new scope.Path({ segments: [[65, 296], [335, 296]], strokeColor: "black", data: { layer: "size-2" }, parent: piece });
    AlterEngine.startAlteration("add_seam");
    const sa = alter.seamAllowancePx;
    AlterEngine.commitAlteration();
    expect(foundOutlines()).toEqual([[200, 100 + sa], [200, 200 + sa]]);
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

  it("shows a princess seam's two templates side by side, panel seams facing and waists level, armhole or shoulder", () => {
    new scope.Layer({ name: "Side front" }).activate();
    Engine.settings.activeLayerName = "Side front";
    new scope.Path.Rectangle({ point: [380, 280], size: [40, 40], strokeColor: "#000000" });
    try {
      AlterEngine.startBustAdjustment();
      for (const style of ["princess", "princess_shoulder"] as const) {
        AlterEngine.setBustPatternType(style);
        const t = AlterEngine.alterState.bustTemplate!;
        const { cfSeamWaist, cfSeamTop } = AlterEngine.alterState;
        const side = t.waistSide.subtract(t.waistCenter).normalize();
        // The centre front's panel seam faces the side front's, on the other side from its side seam.
        expect(cfSeamWaist!.subtract(t.waistCenter).dot(side)).toBeLessThan(0);
        expect(cfSeamWaist!.y).toBeCloseTo(t.waistCenter.y, 3);
        // Each panel seam's top above its waist; the bust point by the side front's panel seam.
        expect(t.armholePoint5.y).toBeLessThan(t.waistCenter.y);
        expect(cfSeamTop!.y).toBeLessThan(cfSeamWaist!.y);
        expect(t.apex.subtract(t.waistCenter).dot(side)).toBeLessThan(t.waistSide.subtract(t.waistCenter).length * 0.25);
        // Only the marks it uses, and both pieces' shapes.
        const handles = AlterEngine.alterState.helperGroup!.children.map((c) => c.data?.isBustHandle).filter(Boolean).sort();
        expect(handles).toEqual(["apex", "armholePoint5", "cfSeamTop", "cfSeamWaist", "waistCenter", "waistSide"]);
        expect(AlterEngine.alterState.helperGroup!.children.filter((c) => c.className === "Path" && (c as paper.Path).closed && (c as paper.Path).dashArray.length)).toHaveLength(2);
      }
      // A shoulder princess's panel seam is longer: its top is higher.
      AlterEngine.setBustPatternType("princess");
      const armhole = AlterEngine.alterState.bustTemplate!.armholePoint5.y;
      AlterEngine.setBustPatternType("princess_shoulder");
      expect(AlterEngine.alterState.bustTemplate!.armholePoint5.y).toBeLessThan(armhole);
      // Moving the side front's waist brings the marks not put anywhere yet with it.
      const t = AlterEngine.alterState.bustTemplate!;
      const apexFromWaist = t.apex.subtract(t.waistCenter);
      AlterEngine.updateBustHandle("waistCenter", t.waistCenter.add(new scope.Point(40, 0)));
      expect(t.apex.subtract(t.waistCenter).getDistance(apexFromWaist)).toBeLessThan(apexFromWaist.length * 0.3);
      // Another style: no centre front.
      AlterEngine.setBustPatternType("dartless");
      expect(AlterEngine.alterState.cfSeamWaist).toBeNull();
    } finally {
      AlterEngine.cancelAlteration();
      scope.project.clear();
    }
  });

  describe("a princess seam", () => {
    /** The biggest shape on a piece: its outline. */
    const outlineOf = (layer: paper.Layer) =>
      (layer.getItems({ match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper && (i.className === "Path" || i.className === "CompoundPath") }) as paper.PathItem[])
        .sort((p, q) => q.bounds.area - p.bounds.area)[0];
    const layerNamed = (name: string | null) => scope.project.layers.find((l) => l.name === name)!;

    /**
     * A side front and a centre front, the template on the side front, and the centre front chosen.
     * `compound`: each piece's outline inside a compound shape, as patterns from a PDF can have.
     */
    function start(compound = false) {
      // A centre front: the centre front straight on the right, the panel seam on the left
      // curving out a little over the bust, from the waist up to the armhole corner.
      const cf = new scope.Layer({ name: "Centre front" });
      new scope.Path({
        segments: [[1520, 330], [1650, 300], [1950, 300], [1950, 1350], [1510, 1350], [[1490, 800], [0, 200], [0, -200]]],
        closed: true,
        strokeColor: "#000000",
        parent: cf,
      });
      // A notch on its panel seam, by the bust.
      new scope.Path({ segments: [[1488, 730], [1502, 736], [1488, 742]], closed: true, strokeColor: "#000000", parent: cf, name: "notch" });
      const side = new scope.Layer({ name: "Side front" });
      side.activate();
      Engine.settings.activeLayerName = "Side front";
      // A side front: panel seam on the left curving out over the bust, armhole corner at the top.
      const outline = new scope.Path({
        segments: [[230, 100], [[300, 160], [-40, 0], [0, 0]], [400, 180], [400, 450], [190, 450], [[170, 280], [0, 60], [0, -60]]],
        closed: true,
        strokeColor: "black",
      });
      // About 11 in tall, as a real side front is.
      outline.scale(3, new scope.Point(0, 0));
      if (compound) {
        for (const [layer, path] of [[cf, cf.children[0] as paper.Path], [side, outline]] as const) {
          const wrapper = new scope.CompoundPath({ strokeColor: "#000000", parent: layer });
          wrapper.addChild(path);
        }
      }
      const before = outline.bounds.clone();
      AlterEngine.startBustAdjustment();
      AlterEngine.setBustPatternType("princess");
      AlterEngine.choosePrincessCentreFront(cf);
      // Put the templates' marks on the pieces: a little off, they snap onto the edges and corners.
      for (const [name, x, y] of [["apex", 600, 810], ["armholePoint5", 695, 304], ["waistCenter", 574, 1346], ["waistSide", 1196, 1347], ["cfSeamWaist", 1514, 1346], ["cfSeamTop", 1524, 334]] as const) {
        AlterEngine.updateBustHandle(name, new scope.Point(x, y));
      }
      return { cf, before };
    }

    it("alters the centre front with the side front, its marks snapped onto its corners and edges", () => {
      try {
        const { cf } = start();
        const alter = AlterEngine.alterState;
        expect(alter.cfOriginalLayerName).toBe("Centre front");
        expect(cf.visible).toBe(false);
        expect(layerNamed(alter.cfAlteredLayerName).visible).toBe(true);
        const t = alter.bustTemplate!;
        for (const [p, x, y] of [[alter.cfSeamWaist!, 1510, 1350], [alter.cfSeamTop!, 1520, 330], [t.armholePoint5, 690, 300], [t.waistCenter, 570, 1350], [t.waistSide, 1200, 1350]] as const) {
          expect(p.x).toBeCloseTo(x);
          expect(p.y).toBeCloseTo(y);
        }
        // Not near a corner: onto the edge.
        AlterEngine.updateBustHandle("cfSeamWaist", new scope.Point(1500, 1000));
        expect(cf.children[0] instanceof scope.Path && (cf.children[0] as paper.Path).getNearestPoint(alter.cfSeamWaist!).getDistance(alter.cfSeamWaist!)).toBeLessThan(0.01);
        AlterEngine.updateBustHandle("cfSeamWaist", new scope.Point(1514, 1346));
        // The bust point stays where it's put.
        expect(t.apex.x).toBe(600);
        // Measured before it's adjusted: the side front's seam, and the centre front's.
        AlterEngine.applyBustAdjust(0, "in", "add");
        const lengths = AlterEngine.princessSeamLengths()!;
        expect(lengths.side).toBeGreaterThan(900);
        expect(lengths.centre).toBeGreaterThan(900);
        // Cancelled, both pieces are as they were.
        AlterEngine.cancelAlteration();
        expect(cf.visible).toBe(true);
        expect(scope.project.layers.filter((l) => l.name.endsWith("(Altered)"))).toHaveLength(0);
      } finally {
        AlterEngine.cancelAlteration();
        scope.project.clear();
      }
    });

    it("overlaps both pieces so their stitched panel seams are the overlap shorter, the side front pivoting at its side seam", () => {
      try {
        start();
        const alter = AlterEngine.alterState;
        AlterEngine.applyBustAdjust(0, "in", "remove");
        const was = AlterEngine.princessSeamLengths()!;
        const sideBefore = outlineOf(layerNamed(alter.alteredLayerName)) as paper.Path;
        const sideSeam = (o: paper.Path) => stitchedSeam(o, new scope.Point(1200, 1350), o.getNearestPoint(new scope.Point(1200, 540)), alter.seamAllowancePx)!.length;
        const sideSeamBefore = sideSeam(sideBefore);
        const cfBefore = outlineOf(layerNamed(alter.cfAlteredLayerName)).bounds.clone();
        alter.princessOverlapPx = 48;
        AlterEngine.applyBustAdjust(0, "in", "remove");
        const now = AlterEngine.princessSeamLengths()!;
        expect(was.side - now.side).toBeCloseTo(48, 0);
        expect(was.centre! - now.centre!).toBeCloseTo(48, 0);
        // The side seam's as long, stitched; the piece's waist where it was.
        const side = outlineOf(layerNamed(alter.alteredLayerName)) as paper.Path;
        expect(Math.abs(sideSeam(side) - sideSeamBefore)).toBeLessThan(2);
        expect(side.bounds.bottom).toBeCloseTo(1350, 0);
        expect(side.bounds.right).toBeCloseTo(1200, 0);
        // The centre front shorter, evenly, its waist where it was.
        const cf = outlineOf(layerNamed(alter.cfAlteredLayerName));
        expect(cf.bounds.height).toBeLessThan(cfBefore.height - 40);
        expect(cf.bounds.bottom).toBeCloseTo(cfBefore.bottom, 0);
        for (const piece of [side, cf]) expect(piece.className === "Path" || (piece as paper.CompoundPath).children.length === 1).toBe(true);
      } finally {
        AlterEngine.cancelAlteration();
        scope.project.clear();
      }
    });

    it("takes the amount off each panel seam's curve at the bust, and keeps both pieces and their marks together", () => {
      try {
        start();
        const alter = AlterEngine.alterState;
        const cfBefore = outlineOf(layerNamed(alter.cfAlteredLayerName)).bounds.clone();
        const sideBefore = outlineOf(layerNamed(alter.alteredLayerName)).bounds.clone();
        AlterEngine.applyBustAdjust(0.25, "in", "remove");
        // The templates' shapes gone; their marks still there to move. The centre front's overlapped a little, to match the side front.
        const helpers = alter.helperGroup!.children;
        const shapes = helpers.filter((c) => c.className === "Path" && (c as paper.Path).closed && (c as paper.Path).dashArray.length && (c as paper.Path).fillColor);
        expect(shapes).toHaveLength(1);
        const overlap = shapes[0].bounds;
        expect(overlap.height).toBeLessThan(40);
        expect(helpers.map((c) => c.data?.isBustHandle).filter(Boolean)).toHaveLength(6);
        // Both panel seams in at the bust (they curve out most near it), not at their ends.
        const cf = outlineOf(layerNamed(alter.cfAlteredLayerName)) as paper.Path;
        const side = outlineOf(layerNamed(alter.alteredLayerName)) as paper.Path;
        expect(cf.bounds.left).toBeGreaterThan(cfBefore.left + 10);
        expect(side.bounds.left).toBeGreaterThan(sideBefore.left + 15);
        for (const [piece, ends] of [[cf, [[1510, 1350], [1520, 330 + overlap.height]]], [side, [[570, 1350], [690, 300]]]] as const) {
          for (const [x, y] of ends) expect(piece.getNearestPoint(new scope.Point(x, y)).getDistance(new scope.Point(x, y))).toBeLessThan(1);
        }
        // The notch went with the seam: still on it.
        const notch = layerNamed(alter.cfAlteredLayerName).children.find((c) => c.name?.startsWith("notch"))!;
        const fromSeam = (o: paper.Path) => o.getNearestPoint(notch.bounds.center).getDistance(notch.bounds.center);
        expect(notch.bounds.center.x).toBeGreaterThan(1495 + 10);
        const original = layerNamed("Centre front");
        const wasNotch = original.children.find((c) => c.name === "notch")!;
        const wasFromSeam = (original.children[0] as paper.Path).getNearestPoint(wasNotch.bounds.center).getDistance(wasNotch.bounds.center);
        // Within 1/32 in: it's right by the overlap, where the seam's joined smoothly across.
        expect(Math.abs(fromSeam(cf) - wasFromSeam)).toBeLessThan(3);
        // The stitched seams no longer than they were.
        const lengths = AlterEngine.princessSeamLengths()!;
        AlterEngine.applyBustAdjust(0, "in", "remove");
        const was = AlterEngine.princessSeamLengths()!;
        expect(lengths.side).toBeLessThan(was.side + 1);
        expect(lengths.centre!).toBeLessThan(was.centre! + 1);

        // With an overlap too, applied: both altered pieces kept, taken back together.
        alter.princessOverlapPx = 48;
        AlterEngine.applyBustAdjust(0.25, "in", "remove");
        const sideName = alter.alteredLayerName!;
        const cfName = alter.cfAlteredLayerName!;
        AlterEngine.commitAlteration();
        expect(layerNamed(sideName).data.alterationRecord.settings.centreFront.originalLayerName).toBe("Centre front");
        expect(layerNamed(sideName).data.alterationRecord.settings.princessOverlapPx).toBe(48);
        expect(layerNamed(cfName).data.alterationRecord.partOf).toBe(sideName);
        expect(layerNamed("Centre front").visible).toBe(false);
        expect(layerNamed(cfName).visible).toBe(true);

        // Changed again from the centre front: both are reopened, as they were.
        AlterEngine.reopenAlteration(layerNamed(cfName));
        expect(alter.mode).toBe("bust_adjustment");
        expect(alter.originalLayerName).toBe("Side front");
        expect(alter.cfOriginalLayerName).toBe("Centre front");
        expect(alter.cfSeamTop!.y).toBeCloseTo(330);
        expect(alter.princessOverlapPx).toBe(48);
        AlterEngine.commitAlteration({ again: true });
        AlterEngine.revertAlteration(layerNamed(cfName));
        expect(layerNamed("Side front").visible).toBe(true);
        expect(layerNamed("Centre front").visible).toBe(true);
        expect(scope.project.layers.filter((l) => l.name.endsWith("(Altered)"))).toHaveLength(0);
      } finally {
        AlterEngine.cancelAlteration();
        scope.project.clear();
      }
    });

    it("alters the pieces' own copies when old altered copies of them are still there", () => {
      try {
        // Left from an alteration before, hidden, ahead of what's made next in the list.
        for (const name of ["Side front (Altered)", "Centre front (Altered)"]) {
          const old = new scope.Layer({ name });
          new scope.Path.Rectangle({ point: [0, 0], size: [10, 10], strokeColor: "#000000", parent: old });
          old.visible = false;
          old.sendToBack();
        }
        start();
        const alter = AlterEngine.alterState;
        expect(alter.alteredLayerName).toBe("Side front (Altered 2)");
        expect(alter.cfAlteredLayerName).toBe("Centre front (Altered 2)");
        const sideBefore = outlineOf(layerNamed(alter.alteredLayerName)).bounds.clone();
        const cfBefore = outlineOf(layerNamed(alter.cfAlteredLayerName)).bounds.clone();
        AlterEngine.applyBustAdjust(1, "in", "add");
        expect(sideBefore.left - outlineOf(layerNamed(alter.alteredLayerName)).bounds.left).toBeGreaterThan(96 * 0.6);
        expect(outlineOf(layerNamed(alter.cfAlteredLayerName)).bounds.height).toBeGreaterThan(cfBefore.height + 20);
      } finally {
        AlterEngine.cancelAlteration();
        scope.project.clear();
      }
    });

    it("changes both pieces for a full bust when their outlines are inside compound shapes", () => {
      try {
        start(true);
        const alter = AlterEngine.alterState;
        const sideBefore = outlineOf(layerNamed(alter.alteredLayerName)).bounds.clone();
        const cfBefore = outlineOf(layerNamed(alter.cfAlteredLayerName)).bounds.clone();
        AlterEngine.applyBustAdjust(1, "in", "add");
        // Each piece's outline is one plain path now, in place of the compound shape.
        for (const name of [alter.alteredLayerName, alter.cfAlteredLayerName]) {
          expect(layerNamed(name).children.filter((c) => !c.data?.isHelper && c.bounds.height > 100).map((c) => c.className)).toEqual(["Path"]);
        }
        const side = outlineOf(layerNamed(alter.alteredLayerName));
        const cf = outlineOf(layerNamed(alter.cfAlteredLayerName));
        expect(sideBefore.left - side.bounds.left).toBeGreaterThan(96 * 0.6);
        expect(cf.bounds.height).toBeGreaterThan(cfBefore.height + 20);
      } finally {
        AlterEngine.cancelAlteration();
        scope.project.clear();
      }
    });

    it("lengthens the centre front by the side front's gaps for a full bust", () => {
      try {
        const { before } = start();
        const alter = AlterEngine.alterState;
        const cfBefore = outlineOf(layerNamed(alter.cfAlteredLayerName)).bounds.clone();
        AlterEngine.applyBustAdjust(1, "in", "add");
        const side = outlineOf(layerNamed(alter.alteredLayerName));
        // About an inch wider at the bust, out past the panel seam; the side seam where it was above.
        expect(before.left - side.bounds.left).toBeGreaterThan(96 * 0.6);
        expect(side.bounds.right).toBeCloseTo(before.right, 0);
        expect(side.bounds.bottom).toBeCloseTo(before.bottom, 0);
        // At the waist, the side seam's taken in by the inch the spread added, tapering from the
        // bust line: it's as long as it was (810 from the side seam's top), so a little above the waist.
        const path = side as paper.Path;
        const nearWaist = Array.from({ length: 2000 }, (_, i) => path.getPointAt((path.length * i) / 2000)).filter((p) => p.y > 1336);
        const rightmost = Math.max(...nearWaist.map((p) => p.x));
        expect(rightmost).toBeGreaterThan(1200 - 96 - 4);
        expect(rightmost).toBeLessThan(1200 - 96 + 6);
        const top = path.getNearestPoint(new scope.Point(1200, 540));
        const corner = nearWaist.find((p) => p.x === rightmost)!;
        const sideSeamLength = top.getDistance(path.getNearestPoint(new scope.Point(1200, 800))) + path.getNearestPoint(new scope.Point(1200, 800)).getDistance(corner);
        expect(Math.abs(sideSeamLength - 810)).toBeLessThan(20);
        // The centre front longer, from the waist up.
        const cf = outlineOf(layerNamed(alter.cfAlteredLayerName));
        expect(cf.bounds.height).toBeGreaterThan(cfBefore.height + 20);
        expect(cf.bounds.bottom).toBeCloseTo(cfBefore.bottom, 0);
      } finally {
        AlterEngine.cancelAlteration();
        scope.project.clear();
      }
    });
  });

  it("goes by a centre front label", () => {
    const layer = new scope.Layer();
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black" });
    new scope.PointText({ point: [280, 250], content: "Centre front" });
    expect(AlterEngine.findCentreFrontSide(layer)).toBe("right");
  });
});
