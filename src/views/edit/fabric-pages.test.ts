import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { drawFabricPages } from "./fabric-pages";

describe("Edit View: fabric pages", () => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    Engine.setSelectedFabric(null);
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(scope);
    scope.project.clear();
  });

  function setupFabric(opts: { width?: number; length?: number; folded?: boolean; pieceHeight?: number } = {}) {
    const layer = new scope.Layer({ name: "Front" });
    new scope.Path.Rectangle({ from: [100, 100], to: [300, 100 + (opts.pieceHeight ?? 400)], strokeColor: "#000" });
    Engine.setCutting(layer, { rows: [{ fabric: "main", count: 1, onFold: false }], confirmed: true });
    Object.assign(Engine.activeFabric(), {
      width: opts.width ?? 20,
      length: opts.length ?? 12,
      unit: "in",
      laidOut: true,
      folded: !!opts.folded,
    });
    Engine.syncLayoutCopies();
    return Engine.fabricPages()[0].rect;
  }

  it("draws the fabric border strictly outside the fabric rect so edge-aligned piece lines stay visible", () => {
    const rect = setupFabric();
    const group = new scope.Group({ insert: false });
    group.data = { isHelper: true };

    for (const selected of [false, true]) {
      Engine.setSelectedFabric(selected ? "main" : null);
      for (const zoom of [1, 0.25]) {
        drawFabricPages(group, zoom);

        const fill = group.children.find((c) => c.data?.fabricPage === "main") as paper.Path;
        expect(fill).toBeDefined();
        expect(fill.hasStroke()).toBe(false);
        expect(fill.bounds.left).toBeCloseTo(rect.left, 5);
        expect(fill.bounds.top).toBeCloseTo(rect.top, 5);
        expect(fill.bounds.right).toBeCloseTo(rect.right, 5);
        expect(fill.bounds.bottom).toBeCloseTo(rect.bottom, 5);

        const ground = group.children.find((c) => c.data?.fabricGround === "main") as paper.Path;
        expect(ground).toBeDefined();
        expect(ground.bounds.left).toBeLessThanOrEqual(rect.left - 12);
        expect(ground.bounds.top).toBeLessThanOrEqual(rect.top - 12);
        expect(ground.bounds.right).toBeGreaterThanOrEqual(rect.right + 12);
        expect(ground.bounds.bottom).toBeGreaterThanOrEqual(rect.bottom + 12);

        const border = group.children.find((c) => c.data?.fabricBorder === "main") as paper.Path;
        expect(border).toBeDefined();
        expect(border.strokeScaling).toBe(false);
        const halfStroke = border.strokeWidth / 2 / zoom;
        expect(border.bounds.left + halfStroke).toBeLessThan(rect.left);
        expect(border.bounds.top + halfStroke).toBeLessThan(rect.top);
        expect(border.bounds.right - halfStroke).toBeGreaterThan(rect.right);
        expect(border.bounds.bottom - halfStroke).toBeGreaterThan(rect.bottom);
      }
    }
  });

  it("draws the folded fabric fold line outside the left edge", () => {
    const rect = setupFabric({ folded: true });
    const group = new scope.Group({ insert: false });
    group.data = { isHelper: true };
    drawFabricPages(group, 0.5);

    const fold = group.children.find((c) => c.data?.fabricFold === "main") as paper.Path;
    expect(fold).toBeDefined();
    expect(fold.strokeScaling).toBe(false);
    const halfStroke = fold.strokeWidth / 2 / 0.5;
    expect(fold.bounds.left + halfStroke).toBeLessThan(rect.left);
  });

  it("draws the overflow dashed border outside the overflow area without crossing the fabric bottom edge", () => {
    const rect = setupFabric({ length: 2, pieceHeight: 600 });
    const group = new scope.Group({ insert: false });
    group.data = { isHelper: true };
    drawFabricPages(group, 0.5);

    const more = group.children.find((c) => c.data?.fabricMoreBorder === "main") as paper.Path;
    expect(more).toBeDefined();
    expect(more.closed).toBe(false);
    expect(more.segments).toHaveLength(4);
    const halfStroke = more.strokeWidth / 2 / 0.5;
    expect(more.bounds.left + halfStroke).toBeLessThan(rect.left);
    expect(more.bounds.right - halfStroke).toBeGreaterThan(rect.right);
    expect(more.bounds.top).toBeGreaterThan(rect.bottom);
    const summary = Engine.getLayoutSummary()!;
    expect(more.bounds.bottom - halfStroke).toBeGreaterThan(rect.top + summary.neededPx);
  });
});
