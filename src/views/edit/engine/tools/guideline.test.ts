import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";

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

describe("Measure: keeping several", () => {
  let scope: paper.PaperScope;
  const at = (x: number, y: number) => new scope.Point(x, y);
  const lengths = () => Engine.settings.guidelines.map((gl) => gl.distance);
  const labels = () => (Engine.guidelinesGroup ? [...new Set(Engine.guidelinesGroup.getItems({ class: scope.PointText }).map((i) => (i as paper.PointText).content))] : []);
  let side: paper.Path;

  beforeEach(() => {
    localStorage.clear();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    Engine.setPaperScope(scope);
    new scope.Layer({ name: "Front" });
    side = new scope.Path.Line({ from: [100, 100], to: [100, 292], strokeColor: "black" });
    new scope.Path.Line({ from: [100, 292], to: [388, 292], strokeColor: "black" });
    Engine.settings.activeTool = "guideline";
  });

  const two = () => {
    Engine.setKeepMeasurements(true);
    Engine.addGuideline(at(400, 100), at(496, 100));
    Engine.addGuideline(at(400, 200), at(592, 200));
  };

  it("adds to the measurements while they're kept, and replaces only the one picked when they aren't", () => {
    two();
    expect(lengths()).toEqual(["1.00", "2.00"]);
    Engine.setKeepMeasurements(false);
    Engine.addGuideline(at(400, 300), at(688, 300));
    expect(lengths()).toEqual(["1.00", "3.00"]);
  });

  it("shows them with other tools only while they're kept", () => {
    two();
    Engine.settings.activeTool = "select";
    Engine.updateGuidelinesOverlay();
    expect(labels()).toEqual(["1.00in 0°", "2.00in 0°"]);
    Engine.setKeepMeasurements(false);
    Engine.updateGuidelinesOverlay();
    expect(Engine.guidelinesGroup).toBeNull();
    expect(lengths()).toHaveLength(2);
  });

  it("keeps line lengths up to date as a line changes with another tool", () => {
    Engine.setKeepMeasurements(true);
    Engine.setLineLengths(true);
    Engine.settings.activeTool = "node";
    Engine.updateGuidelinesOverlay();
    expect(labels().sort()).toEqual(["2.00", "3.00"]);
    const drawn = Engine.guidelinesGroup;
    Engine.updateGuidelinesOverlay();
    expect(Engine.guidelinesGroup).toBe(drawn);
    side.firstSegment.point = at(100, 4);
    Engine.updateGuidelinesOverlay();
    expect(labels()).toEqual(["3.00"]);
  });

  it("picks one by its line or its end, to delete or move it", () => {
    two();
    expect(Engine.pickMeasurementAt(at(450, 102), 5)).toBe(true);
    expect(Engine.activeMeasurement()!.distance).toBe("1.00");
    // Not again: it's picked already.
    expect(Engine.pickMeasurementAt(at(450, 102), 5)).toBe(false);
    expect(Engine.pickMeasureEndAt(at(590, 201), 5)).toBe(1);
    Engine.moveMeasureEnd(1, at(688, 200));
    expect(Engine.activeMeasurement()!.points[1].x).toBe(688);
    Engine.pickMeasurementAt(at(450, 102), 5);
    Engine.deleteMeasurement();
    expect(lengths()).toEqual(["3.00"]);
  });

  it("doesn't measure the same line twice, nor lose a kept one tapped again", () => {
    Engine.setKeepMeasurements(true);
    Engine.measureLineAt(at(100, 200), 6);
    Engine.measureLineAt(at(200, 292), 6);
    expect(lengths()).toEqual(["2.00", "3.00"]);
    for (let i = 0; i < 4; i++) if (!Engine.pickMeasurementAt(at(100, 200), 6)) Engine.measureLineAt(at(100, 200), 6);
    expect(lengths()).toEqual(["2.00", "3.00"]);
    expect(Engine.activeMeasurement()!.distance).toBe("2.00");
  });

  it("clears them all in one step", () => {
    two();
    Engine.clearMeasurements();
    expect(lengths()).toEqual([]);
    expect(Engine.guidelinesGroup).toBeNull();
  });

  it("remembers what's kept showing for the next pattern", () => {
    const reopen = () => {
      Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
      Engine.loadKeptMeasuring();
      return [Engine.settings.keepMeasurements, Engine.settings.lineLengths];
    };
    Engine.setKeepMeasurements(true);
    Engine.setLineLengths(true);
    expect(reopen()).toEqual([true, true]);
    // Line lengths alone aren't: they start off, as before.
    Engine.setKeepMeasurements(false);
    expect(reopen()).toEqual([false, false]);
  });

  it("shows them all in the unit picked in the toolbar, and remembers it", async () => {
    const { renderEditToolbar } = await import("@/views/edit/toolbar");
    const none = () => {};
    const actions = { setTool: none, undo: none, redo: none, flipH: none, flipV: none, rotate: none, toggleDrawer: none, save: none, refresh: none, refreshCanvas: none };
    try {
      two();
      const inches = lengths().map(Number);
      const dropdown = renderEditToolbar(actions).querySelector<HTMLElement>(".edit-measure-unit")!;
      expect(dropdown.textContent).toContain("in");
      document.body.appendChild(dropdown);
      dropdown.querySelector<HTMLElement>(".dropdown-trigger")!.click();
      [...document.querySelectorAll<HTMLElement>(".unit-menu *")].find((o) => o.children.length === 0 && o.textContent === "cm")!.click();
      expect(Engine.settings.guidelines.map((gl) => gl.unit)).toEqual(["cm", "cm"]);
      lengths().forEach((length, i) => expect(Number(length)).toBeCloseTo(inches[i] * 2.54, 1));
      // New ones, and undoing them, stay in it.
      Engine.addGuideline(at(400, 300), at(496, 300));
      expect(Engine.activeMeasurement()!.distance).toBe("2.54");
      Engine.settings.measureUnit = null;
      Engine.loadKeptMeasuring();
      expect(Engine.measureUnit()).toBe("cm");
    } finally {
      localStorage.removeItem("measure-unit");
      document.body.replaceChildren();
    }
  });

  it("is in the fabric's unit until one's picked", () => {
    Engine.settings.fabrics[0].unit = "cm";
    Engine.addGuideline(at(400, 100), at(496, 100));
    expect(Engine.activeMeasurement()).toMatchObject({ unit: "cm", distance: "2.54" });
  });

  it("isn't mixed up with the pieces when an alteration is made with them showing", () => {
    const front = scope.project.activeLayer;
    front.removeChildren();
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: front });
    Engine.settings.activeLayerName = "Front";
    two();
    AlterEngine.startAlteration("add_seam");
    Engine.updateGuidelinesOverlay();
    AlterEngine.centreSeam("upright");
    Engine.updateGuidelinesOverlay();
    AlterEngine.commitAlteration();
    Engine.updateGuidelinesOverlay();
    const overlays = scope.project.getItems({ match: (i: paper.Item) => typeof i.data?.measurement === "number" });
    expect(overlays).toHaveLength(2);
    expect(Engine.exportSVG()).not.toContain("1.00in");
  });

  it("has Clear all in the toolbar once there are two", async () => {
    const { renderEditToolbar } = await import("@/views/edit/toolbar");
    const none = () => {};
    const actions = { setTool: none, undo: none, redo: none, flipH: none, flipV: none, rotate: none, toggleDrawer: none, save: none, refresh: none, refreshCanvas: none };
    const button = (name: string) => renderEditToolbar(actions).querySelector<HTMLElement>(name);
    button(".edit-keep-measurements")!.click();
    expect(Engine.settings.keepMeasurements).toBe(true);
    Engine.addGuideline(at(400, 100), at(496, 100));
    expect(button(".edit-clear-measurements")).toBeNull();
    Engine.addGuideline(at(400, 200), at(592, 200));
    button(".edit-clear-measurements")!.click();
    expect(lengths()).toEqual([]);
  });
});
