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

  it("leaves out its notches and its grainline", () => {
    new scope.Path.Line({ from: [148, 100], to: [148, 112], strokeColor: "black", data: { isGrainline: true } });
    Engine.settings.lineLengths = true;
    Engine.updateGuidelinesOverlay();
    expect([...new Set(labels())].sort()).toEqual(["1.00", "2.00"]);
  });
});
