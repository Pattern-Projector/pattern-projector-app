import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";

describe("Edit View: laying out on more than one fabric", () => {
  let scope: paper.PaperScope;
  const IN = 96;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    // Laid out already (Fit on fabric used): Lay out shows the copies.
    Engine.settings.fabrics.forEach((f) => (f.laidOut = true));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(3000, 2000));
    Engine.setPaperScope(scope);
    scope.project.clear();
    Engine.setFocusHidden([]);
  });

  function addPiece(name: string, x: number, rows: { fabric: string; count: number; onFold?: boolean }[], confirmed = true) {
    const layer = new scope.Layer({ name });
    new scope.Path.Rectangle({ from: [x, 100], to: [x + 4 * IN, 100 + 5 * IN], strokeColor: "#000" });
    Engine.setCutting(layer, { rows: rows.map((r) => ({ onFold: false, ...r })), confirmed });
    return layer;
  }
  const visibleNames = () => scope.project.layers.filter((l) => l.visible && !Engine.isLayoutCopy(l)).map((l) => l.name);
  const copies = () => scope.project.layers.filter((l) => Engine.isLayoutCopy(l));

  function setUp() {
    const front = addPiece("Front", 100, [{ fabric: "main", count: 2 }, { fabric: "interfacing", count: 1 }]);
    const lining = addPiece("Lining", 800, [{ fabric: "lining", count: 2 }], false);
    const back = addPiece("Back", 1500, [{ fabric: "main", count: 1 }]);
    Engine.ensureFabricsFor([{ fabric: "interfacing", count: 1, onFold: false }, { fabric: "lining", count: 1, onFold: false }]);
    for (const f of Engine.settings.fabrics) Object.assign(f, { width: 45, length: 60, unit: "in", laidOut: true });
    return { front, lining, back };
  }

  it("lists the fabrics pieces are cut from, with how many pieces go on each", () => {
    setUp();
    expect(Engine.getLayoutFabrics().map(({ fabric, pieces }) => [fabric.id, pieces])).toEqual([
      ["main", 2],
      ["interfacing", 1],
      ["lining", 1],
    ]);
    expect(Engine.nextFabricKind()).toBe("contrast");
    expect(Engine.getGuessedPieceNames("lining")).toEqual(["Lining"]);
    expect(Engine.getGuessedPieceNames("main")).toEqual([]);
  });

  it("shows only the pieces cut from the fabric, with the copies its row asks for, and shows all again after", () => {
    setUp();
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    expect(visibleNames()).toEqual(["Front", "Back"]);
    // Front is a pair on main: one copy. Back is one.
    expect(copies()).toHaveLength(1);

    Engine.setActiveFabric("lining");
    expect(Engine.activeFabric().id).toBe("lining");
    expect(visibleNames()).toEqual(["Lining"]);
    expect(copies().map((c) => c.data.layoutCopyOf)).toEqual(["Lining"]);

    Engine.setActiveFabric("interfacing");
    expect(visibleNames()).toEqual(["Front"]);
    expect(copies()).toHaveLength(0);

    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    expect(visibleNames()).toEqual(["Front", "Lining", "Back"]);
  });

  it("keeps every piece in the saved pattern while some are hidden for the fabric", () => {
    setUp();
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    Engine.snapshotProject();
    expect(Engine.settings.paperJSON).toContain("Lining");
    expect(Engine.settings.paperJSON).not.toMatch(/"visible":false/);
    expect(visibleNames()).toEqual(["Front", "Back"]);
  });

  it("puts each piece back where it lay on a fabric when switching back", () => {
    const { front } = setUp();
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    const at = () => Engine.getLayerContentBounds(front)!.topLeft.clone();
    // Laid out on main: Front moved to a place there
    front.translate(new scope.Point(-50, 300));
    const onMain = at();

    Engine.setActiveFabric("interfacing");
    // Not placed on interfacing yet: stays where it is. Then moved there.
    expect(at().getDistance(onMain)).toBeLessThan(1);
    front.translate(new scope.Point(200, -20));
    const onInterfacing = at();

    Engine.setActiveFabric("main");
    expect(at().getDistance(onMain)).toBeLessThan(1);
    Engine.setActiveFabric("interfacing");
    expect(at().getDistance(onInterfacing)).toBeLessThan(1);
    expect(Engine.settings.fabrics.find((f) => f.id === "main")!.origins!.Front).toBeDefined();
  });

  it("lays out and sums up one fabric at a time", () => {
    setUp();
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    Engine.autofitPieces();
    const main = Engine.getLayoutSummary();
    expect(main).not.toBeNull();
    Engine.setActiveFabric("lining");
    Engine.autofitPieces();
    const lining = Engine.getLayoutSummary();
    expect(lining!.offNames).toEqual([]);
    expect(lining!.neededPx).toBeGreaterThan(0);
    // Only the lining piece is on this fabric: the front and the back were laid out on main.
    expect(Engine.autofitPieces().placedCount).toBe(2);
  });

  it("does not hide Markings or pieces while not laying out", () => {
    setUp();
    const marks = new scope.Layer({ name: "Markings", data: { isMarkings: true } });
    new scope.Path.Line({ from: [0, 0], to: [10, 10], strokeColor: "#000" });
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    expect(marks.visible).toBe(true);
  });
});
