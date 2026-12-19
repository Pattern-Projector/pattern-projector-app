import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";

describe("Measure: the length of each line between corners", () => {
  let scope: paper.PaperScope;

  /** The labels drawn on the measure overlay. */
  const labels = () => (Engine.guidelinesGroup ? Engine.guidelinesGroup.getItems({ class: scope.PointText }).map((i) => (i as paper.PointText).content) : []);

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    Engine.setPaperScope(scope);
    new scope.Layer({ name: "Front" });
    // 1 in by 2 in.
    new scope.Path.Rectangle({ point: [100, 100], size: [96, 192], strokeColor: "black" });
    Engine.settings.activeTool = "guideline";
  });

  it("shows nothing until it's turned on", () => {
    Engine.updateGuidelinesOverlay();
    expect(labels()).toEqual([]);
  });

  it("labels each side of a piece in inches", () => {
    Engine.settings.lineLengths = true;
    Engine.updateGuidelinesOverlay();
    // The text is drawn twice, a halo under it.
    expect([...new Set(labels())].sort()).toEqual(["1.00", "2.00"]);
    expect(labels()).toHaveLength(8);
  });

  it("measures only what's picked, when something is", () => {
    const small = new scope.Path.Rectangle({ point: [400, 400], size: [48, 48], strokeColor: "black" });
    small.selected = true;
    Engine.settings.lineLengths = true;
    Engine.updateGuidelinesOverlay();
    expect([...new Set(labels())]).toEqual(["0.50"]);
  });

  it("shows and hides them with the Line lengths button, without waiting for the pattern to be touched", async () => {
    const { renderEditToolbar } = await import("@/views/edit/toolbar");
    const none = () => {};
    const actions = { setTool: none, undo: none, redo: none, flipH: none, flipV: none, rotate: none, toggleDrawer: none, save: none, refresh: none, refreshCanvas: none };
    const button = () => renderEditToolbar(actions).querySelector<HTMLElement>(".edit-line-lengths")!;
    button().click();
    expect(new Set(labels())).toEqual(new Set(["1.00", "2.00"]));
    button().click();
    expect(labels()).toEqual([]);
  });

  it("leaves out its notches and its grainline", () => {
    new scope.Path.Line({ from: [148, 100], to: [148, 112], strokeColor: "black", data: { isGrainline: true } });
    Engine.settings.lineLengths = true;
    Engine.updateGuidelinesOverlay();
    expect([...new Set(labels())].sort()).toEqual(["1.00", "2.00"]);
  });
});

describe("Measure: a line tapped, along it", () => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    Engine.setPaperScope(scope);
    new scope.Layer({ name: "Front" });
    // A shoulder, 1 in across, then an armscye: a half circle of radius 96 (an inch) round
    // (400, 400), drawn as 12 short curved paths, as a PDF can have it.
    new scope.Path.Line({ from: [208, 400], to: [304, 400], strokeColor: "#000000" });
    for (let i = 0; i < 12; i++) {
      const a0 = Math.PI + (Math.PI * i) / 12;
      const a1 = Math.PI + (Math.PI * (i + 1)) / 12;
      const am = (a0 + a1) / 2;
      const at = (a: number) => [400 + 96 * Math.cos(a), 400 + 96 * Math.sin(a)];
      new scope.Path.Arc({ from: at(a0), through: at(am), to: at(a1), strokeColor: "#000000" });
    }
    Engine.settings.activeTool = "guideline";
  });

  it("measures the curve tapped through all its paths, from corner to end", () => {
    expect(Engine.measureLineAt(new scope.Point(400, 305), 6)).toBe(true);
    const gl = Engine.settings.guidelines[0];
    expect(Number(gl.distance)).toBeCloseTo(Math.PI, 1);
    expect(gl.points[0].x).toBeCloseTo(304, 0);
    expect(gl.points[1].x).toBeCloseTo(496, 0);
    expect(gl.along!.length).toBeGreaterThan(12);
  });

  it("measures the straight line tapped up to the corner", () => {
    Engine.measureLineAt(new scope.Point(250, 401), 6);
    expect(Number(Engine.settings.guidelines[0].distance)).toBeCloseTo(1, 2);
  });

  it("moves an end along the line, the other staying", () => {
    Engine.measureLineAt(new scope.Point(400, 305), 6);
    // The second end to the top of the curve: half the length.
    Engine.moveMeasureEnd(1, { x: 400, y: 290 });
    const gl = Engine.settings.guidelines[0];
    expect(Number(gl.distance)).toBeCloseTo(Math.PI / 2, 1);
    expect(gl.points[1].y).toBeCloseTo(304, 0);
  });

  it("measures nothing off the lines", () => {
    expect(Engine.measureLineAt(new scope.Point(400, 400), 6)).toBe(false);
    expect(Engine.settings.guidelines).toEqual([]);
  });
});

describe("Measure: a tap where lines lie close together", () => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    Engine.setPaperScope(scope);
    new scope.Layer({ name: "Front" });
    // A construction line, 2 in, right beside a seam, 1 in, drawn in two paths.
    new scope.Path.Line({ from: [100, 100], to: [100, 292], strokeColor: "#cccccc", strokeWidth: 0.5 });
    new scope.Path.Line({ from: [102, 100], to: [102, 150], strokeColor: "#000000" });
    new scope.Path.Line({ from: [102, 150], to: [102, 196], strokeColor: "#000000" });
    // The construction line drawn again over itself.
    new scope.Path.Line({ from: [100, 292], to: [100, 100], strokeColor: "#cccccc", strokeWidth: 0.5 });
    // A filled shape isn't a line.
    new scope.Path.Rectangle({ point: [0, 0], size: [800, 800], fillColor: "#ffffff" });
    Engine.settings.activeTool = "guideline";
  });

  it("measures the bolder line first, of lines as near", () => {
    Engine.measureLineAt(new scope.Point(100.5, 120), 6);
    expect(Engine.settings.guidelines[0].distance).toBe("1.00");
  });

  it("measures the next line there on each tap in the same place, then round again", () => {
    const tap = () => {
      Engine.measureLineAt(new scope.Point(101, 120), 6);
      return Engine.settings.guidelines[0].distance;
    };
    const first = tap();
    const second = tap();
    expect([first, second].sort()).toEqual(["1.00", "2.00"]);
    expect(tap()).toBe(first);
  });
});
