import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import { alterState } from "./state";
import { cutEdges, distanceToCut, extendedCut, hingeFor, sideOf } from "./cut-path";

const P = (x: number, y: number) => new paper.Point(x, y);

describe("A slash and spread's cut", () => {
  // A piece 200 wide and 300 tall.
  let outline: paper.Path;

  beforeEach(() => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    outline = new scope.Path.Rectangle({ point: [100, 100], size: [200, 300] });
    alterState.seamAllowancePx = 0;
  });

  describe("straight", () => {
    // Across the middle, left to right: above it, on its left as drawn, is the side that moves.
    const cut = [P(50, 250), P(350, 250)];

    it("moves the side on its left as drawn", () => {
      const side = sideOf(cut);
      expect(side(P(200, 200))).toBeLessThan(0);
      expect(side(P(200, 300))).toBeGreaterThan(0);
    });

    it("runs on past both ends", () => {
      const path = extendedCut(cut);
      expect(path.firstSegment.point.x).toBeLessThan(-5000);
      expect(path.lastSegment.point.x).toBeGreaterThan(5000);
    });

    it("measures how far a point is from its line, run on both ways", () => {
      expect(distanceToCut(cut, P(200, 260))).toBeCloseTo(10);
      expect(distanceToCut(cut, P(1000, 240))).toBeCloseTo(10);
    });

    it("meets the outline at each side, and hinges where it starts", () => {
      const edges = cutEdges(cut, [outline]);
      expect(edges.near.x).toBeCloseTo(100);
      expect(edges.far.x).toBeCloseTo(300);
      expect(hingeFor(cut, edges).x).toBeCloseTo(100);
    });

    it("hinges on the seam line, in from the edge", () => {
      alterState.seamAllowancePx = 15;
      const hinge = hingeFor(cut, cutEdges(cut, [outline]));
      expect(hinge.x).toBeCloseTo(115);
      expect(hinge.y).toBeCloseTo(250);
    });

    it("keeps its own ends where it doesn't cross the outline", () => {
      const outside = [P(400, 50), P(500, 50)];
      const edges = cutEdges(outside, [outline]);
      expect(edges.near.equals(outside[0])).toBe(true);
      expect(edges.far.equals(outside[1])).toBe(true);
    });
  });

  describe("L-shaped", () => {
    // Down from the top edge (the pivot), turning at (150, 250), out through the left side.
    const cut = [P(150, 80), P(150, 250), P(50, 250)];

    it("moves the inside of its corner only", () => {
      const side = sideOf(cut);
      expect(side(P(120, 200))).toBeLessThan(0);
      expect(side(P(250, 200))).toBeGreaterThan(0);
      expect(side(P(120, 300))).toBeGreaterThan(0);
    });

    it("measures how far a point is from its nearest leg", () => {
      expect(distanceToCut(cut, P(160, 150))).toBeCloseTo(10);
      expect(distanceToCut(cut, P(120, 260))).toBeCloseTo(10);
    });

    it("meets the outline on its first leg near the start and its last leg near the end", () => {
      const edges = cutEdges(cut, [outline]);
      expect(edges.near.x).toBeCloseTo(150);
      expect(edges.near.y).toBeCloseTo(100);
      expect(edges.far.x).toBeCloseTo(100);
      expect(edges.far.y).toBeCloseTo(250);
    });

    it("hinges in from the edge towards its corner", () => {
      alterState.seamAllowancePx = 15;
      const hinge = hingeFor(cut, cutEdges(cut, [outline]));
      expect(hinge.x).toBeCloseTo(150);
      expect(hinge.y).toBeCloseTo(115);
    });
  });
});
