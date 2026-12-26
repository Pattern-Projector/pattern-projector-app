import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { alterationUi } from "../alterations";
import type { EditActions } from "../toolbar";

describe("Placing a seam", () => {
  let scope: paper.PaperScope;
  let layer: paper.Layer;
  const alter = AlterEngine.alterState;
  const ends = () => alter.seamPoints.map((p) => p.point);
  const snapText = () => scope.project.getItems({ class: scope.PointText }).map((i) => (i as paper.PointText).content);

  /** 200 wide at the hem (y 400), 120 at the top (y 100): the right side slants. */
  const uneven = () => new scope.Path({ segments: [[100, 100], [220, 100], [300, 400], [100, 400]], closed: true, strokeColor: "black", parent: layer });

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    layer = new scope.Layer({ name: "Skirt" });
    layer.activate();
    Engine.settings.activeLayerName = "Skirt";
    AlterEngine.useSeamAllowance("0 in", "in");
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("goes through the centre of the piece's full width or height, past its edges", () => {
    uneven();
    AlterEngine.startAlteration("add_seam");
    AlterEngine.centreSeam("upright");
    expect(ends().map((p) => Number(p.x.toFixed(6)))).toEqual([200, 200]);
    expect(ends()[0].y).toBeLessThan(100);
    expect(ends()[1].y).toBeGreaterThan(400);
    expect(AlterEngine.seamCentred()).toBe("upright");
    expect(AlterEngine.seamSplitsPiece()).toBe(true);
    AlterEngine.centreSeam("level");
    expect(ends().map((p) => Number(p.y.toFixed(6)))).toEqual([250, 250]);
    expect(AlterEngine.seamCentred()).toBe("level");
  });

  it("takes the place of a shaped seam", () => {
    uneven();
    AlterEngine.startAlteration("add_seam");
    AlterEngine.addSeamPoint(new scope.Point(160, 300));
    expect(AlterEngine.seamDistance()).toBeNull();
    expect(AlterEngine.seamCentred()).toBeNull();
    AlterEngine.centreSeam("upright");
    expect(ends()).toHaveLength(2);
  });

  it("follows the grainline of a slanted piece, but not one on the bias", () => {
    for (const [turn, slant] of [[10, 10], [45, 0]]) {
      layer.removeChildren();
      const shape = new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: layer });
      if (slant) shape.rotate(slant);
      const middle = new scope.Point(200, 250);
      const half = new scope.Point({ angle: 90 + turn, length: 80 });
      Engine.setGrainlineAt(layer, middle.subtract(half), middle.add(half));
      AlterEngine.startAlteration("add_seam");
      AlterEngine.centreSeam("upright");
      const [a, b] = ends();
      expect(b.subtract(a).angle).toBeCloseTo(90 + slant, 3);
      expect(a.add(b).divide(2).getDistance(middle)).toBeLessThan(0.1);
      AlterEngine.cancelAlteration();
    }
  });

  it("measures to where the piece reaches furthest on each side, and moves to a typed distance from either", () => {
    uneven();
    AlterEngine.startAlteration("add_seam");
    AlterEngine.centreSeam("upright");
    expect(AlterEngine.seamDistance()).toMatchObject({ edge: "near", way: "upright", value: expect.closeTo(100 / 96), most: expect.closeTo(200 / 96) });
    AlterEngine.setSeamDistance(0.5);
    expect(ends().map((p) => Number(p.x.toFixed(6)))).toEqual([148, 148]);
    expect(AlterEngine.seamCentred()).toBeNull();
    AlterEngine.measureSeamFrom("far");
    AlterEngine.setSeamDistance(0.5);
    expect(ends().map((p) => Number(p.x.toFixed(6)))).toEqual([252, 252]);
    // Both are on the pattern, beside their lines.
    expect(snapText()).toEqual(expect.arrayContaining(["1/2 in", "1 9/16 in"]));
  });

  it("finds a distance pressed on the pattern", () => {
    uneven();
    AlterEngine.startAlteration("add_seam");
    AlterEngine.centreSeam("upright");
    expect(AlterEngine.seamHitAt(new scope.Point(150, 245), 5)).toEqual({ kind: "distance", edge: "near" });
    expect(AlterEngine.seamHitAt(new scope.Point(150, 330), 5)).toBeNull();
  });

  it("measures from the stitching line, not seam allowance the app added", () => {
    uneven();
    const cut = new scope.Path.Rectangle({ point: [40, 40], size: [270, 420], strokeColor: "black", parent: layer });
    cut.data = { isSeamAllowance: true };
    AlterEngine.startAlteration("add_seam");
    AlterEngine.centreSeam("upright");
    expect(ends()[0].x).toBeCloseTo(200);
  });

  it("goes by the lines of a piece with no closed outline", () => {
    for (const [from, to] of [[[104, 100], [296, 100]], [[300, 104], [300, 396]], [[296, 400], [104, 400]], [[100, 396], [100, 104]]]) {
      new scope.Path.Line({ from, to, strokeColor: "black", parent: layer });
    }
    AlterEngine.startAlteration("add_seam");
    AlterEngine.centreSeam("upright");
    expect(ends()[0].x).toBeCloseTo(200);
  });

  it("settles a dragged end on corners, middles of edges, the centre and straight with its other end, and says which", () => {
    uneven();
    AlterEngine.startAlteration("add_seam");
    AlterEngine.centreSeam("upright");
    const drag = (x: number, y: number) => {
      AlterEngine.moveSeamPoint(0, new scope.Point(x, y), 8);
      return ends()[0];
    };
    expect(drag(217, 104).round()).toEqual(new scope.Point(220, 100));
    expect(snapText()).toContain("Corner");
    expect(drag(163, 97).round()).toEqual(new scope.Point(160, 100));
    expect(snapText()).toContain("Halfway");
    expect(drag(195, 60).round()).toEqual(new scope.Point(200, 60));
    expect(snapText()).toContain("Centre");
    // Further off than that, it goes where it's dragged.
    expect(drag(185, 60)).toEqual(new scope.Point(185, 60));
    AlterEngine.moveSeamPoint(1, new scope.Point(180, 450), 8);
    expect(ends()[1].x).toBeCloseTo(185);
    expect(snapText()).toContain("Upright");
    AlterEngine.dropSeamPoint();
    expect(snapText()).not.toContain("Upright");
  });

  it("settles on a notch", () => {
    uneven();
    const notch = new scope.Group({ parent: layer });
    Engine.drawNotchMarks(notch, new scope.Point(130, 400), new scope.Point(1, 0), new scope.Point(0, -1), 1);
    AlterEngine.startAlteration("add_seam");
    AlterEngine.moveSeamPoint(1, new scope.Point(133, 404), 8);
    expect(ends()[1].round()).toEqual(new scope.Point(130, 400));
  });

  it("offers centring in the toolbar, but not for Darts into a seam", () => {
    uneven();
    const actions = { refresh: () => {}, refreshCanvas: () => {} } as unknown as EditActions;
    const buttons = () => alterationUi("add_seam").controls(actions).filter((e) => e.className.includes("edit-seam-centre"));
    AlterEngine.startAlteration("add_seam");
    expect(buttons()).toHaveLength(2);
    buttons()[0].click();
    expect(buttons().map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    AlterEngine.cancelAlteration();
    AlterEngine.startAlteration("add_seam", "darts");
    expect(buttons()).toHaveLength(0);
  });

  it("shows the distance as a length and a percentage, and changing either updates the other", () => {
    uneven();
    const actions = { refresh: () => {}, refreshCanvas: () => {} } as unknown as EditActions;
    AlterEngine.startAlteration("add_seam");
    AlterEngine.centreSeam("upright");
    const controls = alterationUi("add_seam").controls(actions);
    const field = (name: string) => controls.find((e) => e.classList.contains(name))!.querySelector("input")!;
    const [length, percent] = [field("edit-seam-distance"), field("edit-seam-percent")];
    const type = (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("change"));
    };
    expect([length.value, percent.value]).toEqual(["1 1/16", "50"]);
    type(percent, "100/4");
    expect(ends()[0].x).toBeCloseTo(150);
    expect([length.value, percent.value]).toEqual(["1/2", "25"]);
    type(length, "1.5625");
    expect(ends()[0].x).toBeCloseTo(250);
    expect(percent.value).toBe("75");
    type(percent, "50");
    expect(AlterEngine.seamCentred()).toBe("upright");
  });

  it("has one unit for the distance and the seam allowance", () => {
    uneven();
    const actions = { refresh: () => {}, refreshCanvas: () => {} } as unknown as EditActions;
    AlterEngine.useSeamAllowance("1 in", "in");
    AlterEngine.startAlteration("add_seam");
    AlterEngine.centreSeam("upright");
    const controls = () => alterationUi("add_seam").controls(actions);
    const units = controls().flatMap((e) => [...(e.matches(".unit-dropdown") ? [e] : []), ...e.querySelectorAll<HTMLElement>(".unit-dropdown")]);
    expect(units).toHaveLength(1);
    document.body.append(units[0]);
    units[0].querySelector<HTMLElement>(".dropdown-trigger")!.click();
    [...document.querySelectorAll<HTMLElement>(".dropdown-item")].find((i) => i.textContent?.trim() === "cm")!.click();
    units[0].remove();
    expect(controls().flatMap((e) => [...e.querySelectorAll("input")].map((i) => i.value))).toEqual(["2.65", "50", "2.5"]);
  });
});
