import { describe, it, expect } from "vitest";
import paper from "paper";
import { waitForImportedRasters } from "./io";

describe("waitForImportedRasters", () => {
  it("waits for an image that's there already to be put in its place", async () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(200, 200));
    // An image already drawn (as one decoded before): loaded at once, its load said a moment later.
    const canvas = document.createElement("canvas");
    canvas.width = 10;
    canvas.height = 10;
    const raster = new scope.Raster(canvas);
    // As paper.js's SVG import does: the image goes in its place once it says it's loaded.
    raster.on("load", () => raster.translate(new scope.Point(50, 50)));
    const group = new scope.Group([raster]);
    expect(raster.loaded).toBe(true);

    await waitForImportedRasters(group);
    expect(raster.position.x).toBeCloseTo(50);
    expect(raster.position.y).toBeCloseTo(50);
  });
});
