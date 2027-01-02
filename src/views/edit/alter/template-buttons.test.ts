/** Two templates' buttons stay clear of each other, and of each other's templates. */
import { beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { drawTemplateButtons } from "./template-buttons";

let scope: paper.PaperScope;
beforeEach(() => {
  scope = new paper.PaperScope();
  scope.setup(new paper.Size(1200, 900));
  Engine.setPaperScope(scope);
  Engine.settings.zoom = 1;
});

/** Draws both templates' buttons, and gives the box round each one's. */
function rows(side: paper.Rectangle, centre: paper.Rectangle) {
  const group = new scope.Group();
  drawTemplateButtons(group, side, 0, { other: centre });
  drawTemplateButtons(group, centre, 0, { other: side, second: true });
  const row = (second: boolean) =>
    group.children.filter((c) => c.data?.isTemplateMove || c.data?.isTemplateFlip).filter((c) => c.data.isSecondTemplate === second).map((c) => c.bounds).reduce((a, b) => a.unite(b));
  return [row(false), row(true)];
}

describe("two templates' buttons", () => {
  const side = () => new scope.Rectangle(400, 200, 300, 150);

  it("go above each template when they're side by side", () => {
    const [one, two] = rows(new scope.Rectangle(300, 300, 200, 300), new scope.Rectangle(600, 250, 200, 300));
    expect(one.bottom).toBeLessThan(300);
    expect(two.bottom).toBeLessThan(250);
  });

  it("go below the second template when it's just under the first", () => {
    const centre = new scope.Rectangle(400, 370, 300, 150);
    const [one, two] = rows(side(), centre);
    expect(one.bottom).toBeLessThan(200);
    expect(two.top).toBeGreaterThan(centre.bottom);
  });

  it("go below the first template when it's just under the second", () => {
    const centre = new scope.Rectangle(400, 30, 300, 150);
    const [one] = rows(side(), centre);
    expect(one.top).toBeGreaterThan(350);
  });

  it("don't cover each other even when the templates are in the same place, with no room below", () => {
    const tall = new scope.Rectangle(400, 200, 300, 690);
    const [one, two] = rows(tall, tall.clone());
    expect(one.intersects(two)).toBe(false);
  });
});
