import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import { besideOutlines, cleanOutline, flatPoints, fromOutlines } from "./clean-outline";
import { piecesFound, searchForOutlines } from "./size-order";
import { outlinesToClean, sizesToClean } from "./size-outlines";
import { defaultSettings, setPaperScope, settings } from "./state";

describe("drawing an outline again as one line", () => {
  let scope: paper.PaperScope;
  let layer: paper.Layer;

  beforeEach(() => {
    Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));
    setPaperScope(scope);
    layer = new scope.Layer({ name: "Front" });
  });

  const line = (d: string, data: object = {}) => {
    const item = d.indexOf("M", 1) > 0 ? new scope.CompoundPath(d) : new scope.Path(d);
    item.strokeColor = new scope.Color("black");
    item.strokeWidth = 1;
    item.data = data;
    return item;
  };
  /** The outlines found on the layer. */
  const found = () => {
    const { search, items } = outlinesToClean(layer, sizesToClean(() => []));
    return { pieces: piecesFound(search, searchForOutlines([search])[0].outlines), items };
  };
  /** The clean outline of the one piece on the layer, in its one size. */
  const clean = () => {
    const { pieces, items } = found();
    expect(pieces).toHaveLength(1);
    return cleanOutline(pieces[0].outlines[0].loop, items)!;
  };
  const corners = (path: paper.Path) => path.segments.map((s) => `${Math.round(s.point.x)},${Math.round(s.point.y)}`).sort();

  it("finds no empty points in a dot drawn as a closed path", () => {
    const dots = ["M10 10Z", "M10 10H10Z", "M10 10H10V10Z"].map((d) => flatPoints(line(d) as paper.Path));
    expect(dots.flat()).not.toContain(undefined);
  });

  it("joins loose lines into one closed line with a point at each corner", () => {
    line("M100 100H500");
    line("M500 700V100");
    line("M100 700H500");
    line("M100 100V400");
    line("M100 700V400");
    const { path, gaps, fitted } = clean();
    expect(path.closed).toBe(true);
    expect(corners(path)).toEqual(["100,100", "100,700", "500,100", "500,700"]);
    expect(gaps).toEqual([]);
    expect(fitted).toBe(0);
  });

  it("keeps a curve exactly as it's drawn", () => {
    const curve = line("M500 100C450 300 600 400 500 700") as paper.Path;
    line("M500 700H100V100H500");
    const { path } = clean();
    for (let i = 0; i <= 50; i++) {
      const p = curve.getPointAt((curve.length * i) / 50);
      expect(path.getNearestPoint(p).getDistance(p)).toBeLessThan(0.01);
    }
    expect(path.segments).toHaveLength(4);
  });

  it("makes a corner of lines that stop short of each other, and says there was a gap", () => {
    line("M100 100H490");
    line("M500 110V700H100V100");
    const { path, gaps } = clean();
    expect(corners(path)).toContain("500,100");
    expect(gaps).toHaveLength(1);
    expect(gaps[0].length).toBeCloseTo(Math.hypot(10, 10));
  });

  it("goes straight across a gap in a curve", () => {
    line("M100 100H500C520 150 530 200 530 300");
    line("M530 306C530 400 520 550 500 700H100V100");
    const { path, gaps } = clean();
    expect(gaps).toHaveLength(1);
    const at = path.getNearestLocation(new scope.Point(530, 303));
    expect(at.distance).toBeLessThan(0.3);
  });

  it("doesn't bend the line across a dart's point where its legs stop short", () => {
    // The legs curve on past where they're cut, by the handles on their ends.
    const leg = line("M100 100H290L300 400") as paper.Path;
    leg.lastSegment.handleOut = new scope.Point(5, 60);
    const other = line("M308 400L318 100H600V700H100V100") as paper.Path;
    other.firstSegment.handleIn = new scope.Point(-5, 60);
    const { path } = clean();
    expect(path.getNearestPoint(new scope.Point(304, 440)).y).toBeLessThan(425);
    expect(path.segments.every((s) => !s.hasHandles())).toBe(true);
  });

  it("carries on past a lengthen line, which isn't in it", () => {
    line("M100 100H500V700H100Z");
    line("M100 400H500");
    expect(corners(clean().path)).toEqual(["100,100", "100,700", "500,100", "500,700"]);
  });

  it("keeps a notch drawn as part of the outline", () => {
    line("M100 100H295L300 112L305 100H500V700H100Z");
    expect(corners(clean().path)).toContain("300,112");
  });

  it("follows one part of a line drawn in several", () => {
    line("M100 100H500V400M200 300L250 350");
    line("M500 400V700H100V100");
    const { path, fitted } = clean();
    expect(corners(path)).toEqual(["100,100", "100,700", "500,100", "500,700"]);
    expect(fitted).toBe(0);
  });

  it("leaves out a notch drawn as a tick, out and back, and keeps it as a line of its own", () => {
    const side = line("M100 100H300V106V100H500V700H100Z");
    const { path } = clean();
    expect(corners(path)).toEqual(["100,100", "100,700", "500,100", "500,700"]);
    const left = besideOutlines(side, fromOutlines([path]))!;
    expect(left.map((p) => p.segments.map((s) => [s.point.x, s.point.y]))).toEqual([[[300, 100], [300, 106]]]);
  });

  it("draws each size with the hem they share", () => {
    settings.patternLayers = [{ id: "a", name: "Size 8", visible: true }, { id: "b", name: "Size 10", visible: true }];
    line("M100 700V100H500V700", { layer: "a" });
    line("M100 700V80H520V700", { layer: "b" });
    line("M100 700H520");
    const { pieces, items } = found();
    const paths = pieces[0].outlines.map((o) => cleanOutline(o.loop, items)!.path);
    expect(paths.map((p) => [p.bounds.width, p.bounds.height].map(Math.round))).toEqual([[420, 620], [400, 600]]);
    expect(paths.map((p) => p.segments.length)).toEqual([4, 4]);
  });

  describe("what a line draws besides the outline", () => {
    const outline = () => fromOutlines([new scope.Path.Rectangle({ point: [100, 100], size: [400, 600], insert: false })]);

    it("is nothing for a line of the outline, or one drawn again beside it", () => {
      expect(besideOutlines(line("M100 100H500V700"), outline())).toEqual([]);
      expect(besideOutlines(line("M103 100V700"), outline())).toEqual([]);
    });

    it("is left alone when it only meets the outline", () => {
      expect(besideOutlines(line("M100 400H500"), outline())).toBeNull();
      expect(besideOutlines(line("M300 100V108"), outline())).toBeNull();
    });

    it("is the dart on the end of a side, up to the outline", () => {
      const left = besideOutlines(line("M100 100V400L250 430"), outline())!;
      expect(left).toHaveLength(1);
      expect(left[0].firstSegment.point.getDistance(new scope.Point(100, 400))).toBeLessThan(2.5);
      expect(left[0].lastSegment.point.getDistance(new scope.Point(250, 430))).toBeLessThan(0.01);
    });

    it("keeps the inside part of a line drawn in several", () => {
      const left = besideOutlines(line("M100 100H500M200 300L250 350"), outline())!;
      expect(left).toHaveLength(1);
      expect(Math.round(left[0].length)).toBe(71);
    });
  });
});
