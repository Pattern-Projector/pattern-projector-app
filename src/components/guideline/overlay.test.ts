import { describe, it, expect } from "vitest";
import { getMirrorSideButtons } from "./overlay";
import { getMirrorClipLine } from "@/views/project/webgl-renderer";
import type { Line, Matrix3x3 } from "@/views/project/engine";

const vertical: Line = {
  points: [{ x: 0, y: 0 }, { x: 0, y: 100 }],
  unit: "in",
  distance: "1",
  angle: "90",
  arrowEndIndex: 1,
};
const identity: Matrix3x3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
// The pattern turned 180° on screen.
const rotated: Matrix3x3 = [-1, 0, 0, 0, -1, 0, 0, 0, 1];

describe("mirror side buttons", () => {
  it("puts one button on each side of the guideline's midpoint", () => {
    const buttons = getMirrorSideButtons(vertical, identity);
    expect(buttons.map((b) => b.side)).toEqual(["left", "right"]);
    const [left, right] = buttons;
    expect(left.y).toBeCloseTo(50);
    expect(right.y).toBeCloseTo(50);
    expect(Math.sign(left.x)).toBe(-Math.sign(right.x));
  });

  it("places each button on the half of the pattern its mirror keeps, even when rotated", () => {
    for (const matrix of [identity, rotated]) {
      for (const b of getMirrorSideButtons(vertical, matrix)) {
        // Map the button back into pattern space and check it is on the kept side.
        const inPattern = matrix === rotated ? { x: -b.x, y: -b.y } : { x: b.x, y: b.y };
        const clip = getMirrorClipLine(vertical.points[0], vertical.points[1], b.side)!;
        // The mirror keeps the side where the clip normal points; the line passes through x = 0.
        const sideOfLine = inPattern.x * clip.nx + (inPattern.y - 50) * clip.ny;
        expect(sideOfLine).toBeGreaterThan(0);
      }
    }
  });

  it("shows the left button on screen-right when the pattern is turned around", () => {
    const left = getMirrorSideButtons(vertical, identity).find((b) => b.side === "left")!;
    const leftRotated = getMirrorSideButtons(vertical, rotated).find((b) => b.side === "left")!;
    expect(left.x).toBeLessThan(0);
    expect(leftRotated.x).toBeGreaterThan(0);
  });

  it("draws the buttons for the selected line even after it has been drawn or dragged", async () => {
    const { renderGuidelinesOverlay } = await import("./overlay");
    const Engine = await import("@/views/project/engine");
    const settings = {
      ...Engine.settings,
      isCalibrating: false,
      isZoomedOut: false,
      showGuideline: true,
      isDrawing: true,
      lines: [vertical],
      selectedLineIndex: 0,
    } as any;
    const { innerHTML } = renderGuidelinesOverlay(settings, {
      isPanning: false,
      workspaceRect: { width: 800, height: 600 },
      totalW: 612,
      totalH: 792,
      isSVG: true,
    });
    expect(innerHTML).toContain('data-mirror-side="left"');
    expect(innerHTML).toContain('data-mirror-side="right"');
    expect(innerHTML).toContain('polyline class="mirror-side-icon"');
    expect(innerHTML).not.toContain('polygon class="mirror-side-icon"');
  });
});
