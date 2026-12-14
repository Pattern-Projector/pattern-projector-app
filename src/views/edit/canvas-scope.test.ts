import { describe, it, expect, afterEach } from "vitest";
import { createEditCanvas } from "./canvas";
import * as Engine from "./engine";

describe("edit canvas", () => {
  const open: { cleanup: () => void }[] = [];
  afterEach(() => open.splice(0).forEach((c) => c.cleanup()));
  const newCanvas = () => {
    const canvas = createEditCanvas();
    open.push(canvas);
    return { canvas, scope: Engine.paperScope! };
  };
  const close = (c: { cleanup: () => void }) => {
    open.splice(open.indexOf(c), 1);
    c.cleanup();
  };

  it("draws on the newer canvas after the older one closes, even if paper.js last heard from the older one", () => {
    const older = newCanvas();
    const newer = newCanvas();
    // An event on the older canvas (an image loading) makes it paper.js's active one.
    older.scope.activate();
    close(older.canvas);
    expect(Engine.paperScope).toBe(newer.scope);
    // Placing a label measures its text, which needs a canvas that's showing.
    const text = new Engine.paperScope!.PointText({ content: "Cap" });
    text.position = new Engine.paperScope!.Point(10, 10);
    expect(text.project).toBe(newer.scope.project);
    expect(text.view).toBeTruthy();
  });

  it("goes back to the canvas still showing when one made after it closes first", () => {
    const showing = newCanvas();
    const stale = newCanvas();
    close(stale.canvas);
    expect(Engine.paperScope).toBe(showing.scope);
    expect(new Engine.paperScope!.Path().project).toBe(showing.scope.project);
  });

  it("has no canvas once the last one closes", () => {
    const only = newCanvas();
    close(only.canvas);
    expect(Engine.paperScope).toBeNull();
  });
});
