import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { drawDashesAsFilled } from "./engine/filled-dashes.testing";
import { noSizesNote, sayNoSizes } from "./no-sizes";

describe("Edit View: why no sizes were found", () => {
  let scope: paper.PaperScope;
  const square = (side: number, style: object = {}) => new scope.Path.Rectangle({ point: [400 - side / 2, 400 - side / 2], size: [side, side], strokeColor: "#ff0000", strokeWidth: 2, ...style });
  const said = () => noSizesNote(() => {}).querySelector(".edit-drawer-hint")!.textContent;
  const reason = () => Engine.whyNoSizes().reason;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    Engine.settings.patternLayers = [];
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));
    Engine.setPaperScope(scope);
    new scope.Layer({ name: "Secret Dress Front" });
    Engine.resetHistory("Opened");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("says when there's nothing drawn", () => {
    expect(reason()).toBe("empty");
  });

  it("says when every line looks the same", () => {
    square(300);
    square(340);
    expect(reason()).toBe("alike");
    expect(said()).toContain("look the same");
  });

  it("says when the pattern is a picture", () => {
    const picture = new scope.Raster();
    picture.size = new scope.Size(40, 40);
    expect(reason()).toBe("picture");
  });

  it("says how many line styles there are when they make too few outlines", () => {
    square(300);
    square(340, { strokeColor: "#0000ff" });
    expect(reason()).toBe("outlines");
    expect(said()).toContain("There are 2 line styles");
  });

  it("says when the lines picked make no sizes", () => {
    const lines = ["#ff0000", "#0000ff"].map((strokeColor, i) => new scope.Path.Line({ from: [100, 100 + 50 * i], to: [500, 100 + 50 * i], strokeColor, strokeWidth: 2 }));
    Engine.settings.styleSizes = lines.map((l) => Engine.sizeStyleKeyOf(l)!);
    expect(reason()).toBe("picked");
  });

  it("offers Clean up when the dashes are drawn as shapes, and not otherwise", () => {
    square(300, { dashArray: [9, 6] });
    square(340, { dashArray: [18, 3] });
    drawDashesAsFilled(scope);
    expect(reason()).toBe("filled");
    const cleanUp = vi.fn();
    noSizesNote(cleanUp).querySelector<HTMLElement>(".edit-no-sizes-clean-up")!.click();
    expect(cleanUp).toHaveBeenCalledOnce();

    scope.project.activeLayer.removeChildren();
    square(300);
    expect(noSizesNote(cleanUp).querySelector(".edit-no-sizes-clean-up")).toBeNull();
  });

  it("copies counts and line styles, with nothing of what's in the pattern", async () => {
    Engine.settings.patternLayers = [{ id: "a", name: "Secret Layer", visible: true }];
    square(300);
    square(340, { strokeColor: "#0000ff", dashArray: [9, 6] });
    new scope.PointText({ point: [400, 400], content: "Secret words" });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("ClipboardItem", undefined);
    noSizesNote().querySelector<HTMLElement>(".edit-copy-size-details")!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    const text: string = writeText.mock.calls[0][0];
    expect(text).toContain("Sizes not found: outlines");
    expect(text).toContain("Lines: 2, other shapes: 0, text: 1, pictures: 0");
    expect(text).toMatch(/#ff0000 [\d.]+ wide, solid: 1 lines, 1200 long, 1 outlines/);
    expect(text).toMatch(/#0000ff [\d.]+ wide, dashes 9\/6: 1 lines, 1360 long, 1 outlines/);
    expect(text).not.toMatch(/secret/i);
  });

  it("offers the details after lines are picked too", () => {
    square(300);
    sayNoSizes();
    const toast = document.querySelector(".toast:last-child")!;
    expect(toast.textContent).toContain("look the same");
    expect(toast.querySelector(".toast-action")!.textContent).toBe("Copy details");
  });
});
