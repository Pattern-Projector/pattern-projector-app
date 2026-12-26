import { afterEach, beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";

describe("Measurements that follow the piece", () => {
  let scope: paper.PaperScope;
  let piece: paper.Layer;
  let outline: paper.Path;
  const at = (x: number, y: number) => new scope.Point(x, y);
  const lengths = () => Engine.settings.guidelines.map((gl) => gl.distance);
  const labels = () =>
    Engine.guidelinesGroup ? [...new Set(Engine.guidelinesGroup.getItems({ class: scope.PointText }).map((i) => (i as paper.PointText).content))] : [];
  const drawn = () => {
    Engine.updateGuidelinesOverlay();
    return labels();
  };
  const ends = (i = 0) => Engine.settings.guidelines[i].points.map((p) => [Math.round(p.x), Math.round(p.y)]);

  beforeEach(() => {
    localStorage.clear();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    Engine.setPaperScope(scope);
    piece = new scope.Layer({ name: "Skirt" });
    Engine.settings.activeLayerName = "Skirt";
    // 2 in across the waist, 4 in down the centre, slanting to 3 in at the hem.
    outline = new scope.Path({ segments: [[100, 100], [292, 100], [388, 484], [100, 484]], closed: true, strokeColor: "black" });
    Engine.settings.activeTool = "guideline";
    Engine.setKeepMeasurements(true);
    Engine.resetHistory();
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("moves, turns and flips with the piece", () => {
    Engine.measureLineAt(at(100, 300), 5);
    Engine.addGuideline(at(150, 200), at(246, 200));
    Engine.pushHistory();
    piece.children.forEach((c) => c.translate(at(200, 50)));
    // Drawn there as it's moved, before anything's saved.
    drawn();
    expect(Engine.guidelinesGroup!.bounds.left).toBeGreaterThan(200);
    Engine.pushHistory();
    expect(ends(1)).toEqual([[350, 250], [446, 250]]);
    outline.scale(-1, 1, at(400, 0));
    Engine.pushHistory();
    expect(ends(1)).toEqual([[450, 250], [354, 250]]);
    outline.rotate(90, at(400, 300));
    Engine.pushHistory();
    expect(ends(1)).toEqual([[450, 350], [450, 254]]);
    expect(lengths()).toEqual(["4.00", "1.00"]);
  });

  it("is measured again when the line's reshaped, as one step with the change", () => {
    Engine.measureLineAt(at(100, 300), 5);
    Engine.addGuideline(at(100, 484), at(388, 484));
    Engine.saveSettings();
    Engine.pushHistory();
    outline.segments[3].point = at(4, 580);
    expect(drawn()[0]).toBe("5.10in");
    // Not written down till the change is.
    expect(lengths()).toEqual(["4.00", "3.00"]);
    Engine.pushHistory();
    expect(lengths()).toEqual(["5.10", "4.12"]);
    Engine.undo();
    expect(lengths()).toEqual(["4.00", "3.00"]);
    expect(ends(1)).toEqual([[100, 484], [388, 484]]);
    Engine.redo();
    expect(lengths()).toEqual(["5.10", "4.12"]);
  });

  it("doesn't make a step when nothing's changed", () => {
    Engine.measureLineAt(at(100, 300), 5);
    Engine.pushHistory();
    const steps = Engine.getHistoryList().length;
    Engine.pushHistory();
    Engine.pushHistory();
    expect(Engine.getHistoryList()).toHaveLength(steps);
  });

  it("follows each of two pieces it's measured between", () => {
    const other = new scope.Layer({ name: "Band" });
    new scope.Path.Rectangle({ point: [500, 100], size: [96, 200], strokeColor: "black" });
    Engine.addGuideline(at(292, 100), at(500, 100));
    Engine.pushHistory();
    other.children[0].translate(at(96, 0));
    Engine.pushHistory();
    expect(ends()).toEqual([[292, 100], [596, 100]]);
  });

  it("follows an alteration while it's made, goes back if it's cancelled, and stays when it's applied and undone", () => {
    Engine.measureLineAt(at(100, 300), 5);
    Engine.pushHistory();
    const lengthen = () => {
      AlterEngine.startAlteration("slash_spread", "lengthen");
      AlterEngine.applySpread(1);
    };
    lengthen();
    expect(drawn()).toEqual(["5.00in"]);
    AlterEngine.cancelAlteration();
    expect(drawn()).toEqual(["4.00in"]);
    expect(lengths()).toEqual(["4.00"]);
    lengthen();
    AlterEngine.commitAlteration();
    expect(lengths()).toEqual(["5.00"]);
    expect(drawn()).toEqual(["5.00in"]);
    AlterEngine.revertAlteration();
    expect(lengths()).toEqual(["4.00"]);
    expect(drawn()).toEqual(["4.00in"]);
  });

  it("stays on the part it's on when a piece is cut in two, and is faint when a seam cuts what it measured", () => {
    Engine.measureLineAt(at(200, 100), 5);
    Engine.measureLineAt(at(100, 300), 5);
    Engine.pushHistory();
    AlterEngine.useSeamAllowance("0 in", "in");
    AlterEngine.startAlteration("add_seam");
    AlterEngine.centreSeam("level");
    AlterEngine.commitAlteration();
    drawn();
    expect(ends(0)).toEqual([[100, 100], [292, 100]]);
    expect(lengths()).toEqual(["2.00", "4.00"]);
    const faint = Engine.guidelinesGroup!.children.filter((g) => typeof g.data?.measurement === "number").map((g) => g.opacity < 1);
    expect(faint).toEqual([false, true]);
  });

  it("goes away with a piece that's hidden and comes back with it, and isn't what Delete takes away then", () => {
    Engine.measureLineAt(at(100, 300), 5);
    const other = new scope.Layer({ name: "Band" });
    new scope.Path.Rectangle({ point: [500, 100], size: [96, 200], strokeColor: "black" });
    Engine.measureLineAt(at(550, 100), 5);
    other.visible = false;
    expect(drawn()).toEqual(["4.00in"]);
    Engine.deleteMeasurement();
    expect(lengths()).toEqual(["1.00"]);
    other.visible = true;
    expect(drawn()).toEqual(["1.00in"]);
  });

  it("stays with a piece that's renamed", () => {
    Engine.measureLineAt(at(100, 300), 5);
    Engine.pushHistory();
    Engine.renamePiece(piece, "Front skirt");
    expect(drawn()).toEqual(["4.00in"]);
    Engine.pushHistory();
    outline.translate(at(50, 0));
    Engine.pushHistory();
    expect(ends()[0][0]).toBe(150);
  });

  it("follows its own size where sizes are nested", () => {
    for (const by of [6, 12]) {
      const size = outline.clone();
      size.segments[1].point = size.segments[1].point.add(at(by, 0));
      size.segments[2].point = size.segments[2].point.add(at(by, by));
      size.segments[3].point = size.segments[3].point.add(at(0, by));
    }
    Engine.measureLineAt(at(250, 490), 2);
    expect(lengths()).toEqual(["3.06"]);
    Engine.pushHistory();
    piece.children.forEach((c) => c.translate(at(6, 6)));
    Engine.pushHistory();
    expect(lengths()).toEqual(["3.06"]);
    expect(ends().map(([x]) => x).sort()).toEqual([106, 400]);
  });

  it("puts measurements from an older file on the piece when it's saved", () => {
    Engine.settings.guidelines = [{ points: [{ x: 100, y: 100 }, { x: 292, y: 100 }], distance: "2.00", unit: "in", arrowEndIndex: 1 }];
    Engine.pushHistory();
    outline.translate(at(0, 30));
    Engine.pushHistory();
    expect(ends()).toEqual([[100, 130], [292, 130]]);
  });

  it("moves an end where it's dragged, and follows from there", () => {
    Engine.addGuideline(at(100, 300), at(200, 300));
    Engine.pushHistory();
    Engine.moveMeasureEnd(1, { x: 240, y: 300 });
    expect(ends()).toEqual([[100, 300], [240, 300]]);
    Engine.pushHistory();
    outline.translate(at(10, 0));
    Engine.pushHistory();
    expect(ends()).toEqual([[110, 300], [250, 300]]);
  });

  it("keeps to the piece's corners when a dart's added to the edge it measures", () => {
    Engine.measureLineAt(at(200, 100), 5);
    Engine.measureLineAt(at(100, 300), 5);
    Engine.addGuideline(at(100, 100), at(292, 100));
    Engine.pushHistory();
    AlterEngine.startAlteration("dart");
    AlterEngine.alterState.spreadAmount = 0.5;
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
    const corners = scope.project.layers.filter((l) => l.visible).flatMap((l) => l.getItems({ class: scope.Path, match: (i: paper.Path) => i.closed && !i.data?.isHelper }) as paper.Path[]).flatMap((p) => p.segments.map((s) => s.point));
    const isCorner = ([x, y]: number[]) => corners.some((c) => c.getDistance(at(x, y)) < 2);
    for (const i of [0, 1, 2]) expect(ends(i).every(isCorner)).toBe(true);
    // Round the dart's edge, a little longer than the waist was. The centre's as long as it was.
    expect(Number(lengths()[0])).toBeGreaterThan(2);
    expect(Number(lengths()[0])).toBeLessThan(2.75);
    expect(lengths()[1]).toBe("4.00");
    expect(ends(2)).toEqual(ends(0)[0][0] < ends(0)[1][0] ? ends(0) : [...ends(0)].reverse());
  });
});
