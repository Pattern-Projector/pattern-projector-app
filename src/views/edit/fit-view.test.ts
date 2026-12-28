import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { createFitToScreen } from "./fit-view";

describe("moving part of the pattern to the middle of the screen", () => {
  let fit: ReturnType<typeof createFitToScreen>;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const workspace = document.createElement("div");
    const canvas = { workspace, updateTransform: () => {}, renderDrawings: () => {} } as unknown as Parameters<typeof createFitToScreen>[0]["canvas"];
    // With no layout in the tests, the screen is 800 by 600 with nothing over it.
    fit = createFitToScreen({ canvas, strip: document.createElement("div"), drawerSlot: document.createElement("div"), isDrawerOpen: () => false });
  });

  const view = () => ({ zoom: Engine.settings.zoom, x: Math.round(-Engine.settings.panX / Engine.settings.zoom), y: Math.round(-Engine.settings.panY / Engine.settings.zoom) });

  it("keeps the zoom when it fits", () => {
    Engine.settings.zoom = 0.2;
    fit(new paper.Rectangle(5000, 3000, 1000, 2000), { keepZoom: true });
    expect(view()).toEqual({ zoom: 0.2, x: 5500, y: 4000 });
  });

  it("zooms out when it's too big", () => {
    Engine.settings.zoom = 1;
    fit(new paper.Rectangle(5000, 3000, 1000, 2000), { keepZoom: true });
    expect(view()).toEqual({ zoom: 0.27, x: 5500, y: 4000 });
  });
});
