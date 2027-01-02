import { afterEach, beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { alterationUi } from "../alterations";
import type { EditActions } from "../toolbar";

describe("Slash and spread's toolbar", () => {
  let scope: paper.PaperScope;
  let bar: HTMLElement;
  const alter = AlterEngine.alterState;
  const draw = () => bar.replaceChildren(...alterationUi("slash_spread").controls(actions));
  const actions = { refresh: () => draw(), refreshCanvas: () => {} } as unknown as EditActions;
  const shown = () => bar.querySelector(".edit-alter-cut .dropdown-label")?.textContent;
  const choose = (label: string) => {
    bar.querySelector<HTMLElement>(".edit-alter-cut .dropdown-trigger")!.click();
    [...document.querySelectorAll<HTMLElement>(".dropdown-item")].find((i) => i.textContent === label)!.click();
  };
  const press = (label: string) => [...bar.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === label)!.click();

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const layer = new scope.Layer({ name: "Front" });
    layer.activate();
    Engine.settings.activeLayerName = "Front";
    new scope.Path.Rectangle({ point: [100, 100], size: [400, 400], strokeColor: "black", parent: layer });
    bar = document.createElement("div");
    document.body.append(bar);
    AlterEngine.startAlteration("slash_spread");
    draw();
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
    document.body.replaceChildren();
  });

  it("shows the type of cut that's chosen", () => {
    expect(shown()).toBe("Straight cut");
    choose("L-shaped cut");
    expect([shown(), AlterEngine.cutShape()]).toEqual(["L-shaped cut", "l"]);
    choose("Several cuts");
    expect([shown(), AlterEngine.cutShape(), !!alter.slashSeveral]).toEqual(["Several cuts", "straight", true]);
    choose("L-shaped cut");
    expect([shown(), AlterEngine.cutShape(), alter.slashSeveral]).toEqual(["L-shaped cut", "l", null]);
    choose("Several cuts");
    choose("Straight cut");
    expect([shown(), AlterEngine.cutShape(), alter.slashSeveral]).toEqual(["Straight cut", "straight", null]);
  });

  it("offers a pivot at the corner only for an L that pivots", () => {
    const place = () => bar.querySelector(".edit-alter-pivot-place");
    expect(place()).toBeNull();
    choose("L-shaped cut");
    press("At corner");
    expect(alter.currentSpreadPivot!.getDistance(alter.slashCorners[0])).toBeLessThan(1e-6);
    press("Parallel");
    expect(place()).toBeNull();
    press("Pivot");
    expect(AlterEngine.pivotsAtCorner()).toBe(true);
    press("At edge");
    expect(alter.currentSpreadPivot!.getDistance(alter.slashCorners[0])).toBeGreaterThan(1);
  });

  it("turns a relief cut on and off, for a pivot", () => {
    press("Relief cut");
    expect(AlterEngine.hasRelief()).toBe(true);
    press("Relief cut");
    expect(AlterEngine.hasRelief()).toBe(false);
    press("Parallel");
    expect(bar.querySelector(".edit-alter-relief")).toBeNull();
  });
});
