import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import { exportProjectSVG, layerStrokeBounds } from "./svg-parts";
import { makeEdit, makePattern, random } from "./pattern-edits.testing";

const hex = (rnd: () => number) => `#${Math.floor(rnd() * 0xffffff).toString(16).padStart(6, "0")}`;

/** What paper.js writes for the whole project. */
const whole = (project: paper.Project) => project.exportSVG({ asString: true, bounds: "content" }) as unknown as string;
/** What's written with the parts kept since last time. */
const kept = (project: paper.Project) => new XMLSerializer().serializeToString(exportProjectSVG(project));

describe("the pattern written as SVG with unchanged parts kept", () => {
  let scope: paper.PaperScope;
  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    scope.project.clear();
  });

  /** Changes to style, which the SVG writes and the history's random edits mostly don't. */
  const restyle = (rnd: () => number, n: number) => {
    const items = scope.project.getItems({ match: (i: paper.Item) => i.layer?.name !== "Background" });
    const item = items[Math.floor(rnd() * items.length)];
    if (!item) return;
    const kinds = [
      () => (item.strokeWidth = 1 + (n % 4)),
      () => (item.opacity = 0.5),
      () => (item.dashArray = [n % 5 + 1, 2]),
      () => (item.strokeScaling = !item.strokeScaling),
      () => (item.fillColor = new scope.Color(hex(rnd))),
      () => (item.blendMode = "multiply"),
      () => (item.name = `Item ${n}`),
      () => (item.visible = !item.visible),
      // Zoom: lines that don't widen with it reach further or less far.
      () => (scope.view.zoom = 0.5 + rnd() * 2),
    ];
    kinds[Math.floor(rnd() * kinds.length)]();
  };

  it("is exactly what paper.js writes for the whole pattern, whatever's changed", () => {
    for (const seed of [1, 2, 3]) {
      scope.project.clear();
      makePattern(scope);
      const rnd = random(seed);
      for (let n = 0; n < 300; n++) {
        if (rnd() < 0.5) makeEdit(scope, rnd, n);
        else restyle(rnd, n);
        if (rnd() < 0.4) {
          expect(kept(scope.project)).toBe(whole(scope.project));
          for (const layer of scope.project.layers) expect(layerStrokeBounds(scope.project, layer).equals(layer.strokeBounds)).toBe(true);
        }
      }
    }
  });

  it("writes again only the parts that changed", () => {
    makePattern(scope);
    const layer = scope.project.layers[1];
    for (let i = 0; i < 20; i++) layer.addChild(new scope.Path.Line({ from: [i, 0], to: [i, 50], strokeColor: "#000000" }));
    // The children of layers paper.js writes itself (a kept one's stand-in has a class of its own).
    const written: paper.Item[] = [];
    const exportSVG = scope.project.exportSVG.bind(scope.project);
    scope.project.exportSVG = ((options: { onExport?: (item: paper.Item, node: Element) => Element }) =>
      exportSVG({
        ...options,
        onExport: (item: paper.Item, node: Element) => {
          if (item.parent?.className === "Layer" && !Object.prototype.hasOwnProperty.call(item, "_class")) written.push(item);
          return options.onExport!(item, node);
        },
      } as object)) as typeof scope.project.exportSVG;
    kept(scope.project);
    expect(written.length).toBeGreaterThan(20);
    written.length = 0;
    const line = layer.lastChild as paper.Path;
    line.strokeColor = new scope.Color("#ff0000");
    // In place: paper.js doesn't say so; the part's data is compared.
    (layer.firstChild as paper.Item).data.n = 1;
    kept(scope.project);
    expect(written).toEqual([layer.firstChild, line]);
  });

  it("puts what points elsewhere in the file (a gradient) in as paper.js writes it each time", () => {
    makePattern(scope);
    const group = new scope.Group({ insert: false });
    group.addChild(new scope.Path.Rectangle({
      point: [0, 0],
      size: [20, 20],
      fillColor: new scope.Color({ gradient: { stops: ["#ff0000", "#0000ff"] }, origin: [0, 0], destination: [20, 0] }),
    }));
    scope.project.layers[1].addChild(group);
    expect(kept(scope.project)).toBe(whole(scope.project));
    expect(kept(scope.project)).toBe(whole(scope.project));
  });
});
