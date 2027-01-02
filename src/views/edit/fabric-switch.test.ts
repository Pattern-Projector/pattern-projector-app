import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import * as AlterEngine from "./alter-engine";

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
  });

  function addPiece(name: string, x: number, rows: { fabric: string; count: number; onFold?: boolean }[], confirmed = true) {
    const layer = new scope.Layer({ name });
    new scope.Path.Rectangle({ from: [x, 100], to: [x + 4 * IN, 100 + 5 * IN], strokeColor: "#000" });
    Engine.setCutting(layer, { rows: rows.map((r) => ({ onFold: false, ...r })), confirmed });
    return layer;
  }
  const visibleNames = () => scope.project.layers.filter((l) => l.visible && l.name !== "Background").map((l) => l.name);
  /** The copies on a fabric, as the pieces they're of. */
  const copiesOn = (fabric: string) => Engine.layoutCopies().filter((c) => c.data.layoutFabric === fabric).map((c) => c.data.layoutCopyOf);
  function setUp() {
    const front = addPiece("Front", 100, [{ fabric: "main", count: 2 }, { fabric: "interfacing", count: 1 }]);
    const lining = addPiece("Lining", 800, [{ fabric: "lining", count: 2 }], false);
    const back = addPiece("Back", 1500, [{ fabric: "main", count: 1 }]);
    Engine.ensureFabricsFor([{ fabric: "interfacing", count: 1, onFold: false }, { fabric: "lining", count: 1, onFold: false }]);
    for (const f of Engine.settings.fabrics) Object.assign(f, { width: 45, length: 60, unit: "in", laidOut: true });
    return { front, lining, back };
  }

  it("adds the fabrics pieces are cut from, and knows which pieces' cutting is a guess", () => {
    setUp();
    expect(Engine.settings.fabrics.map((f) => f.id)).toEqual(["main", "interfacing", "lining"]);
    expect(Engine.getUsedFabrics().map((f) => f.id)).toEqual(["main", "interfacing", "lining"]);
    Engine.addFabricOfKind("contrast");
    expect(Engine.settings.fabrics.map((f) => f.id)).toEqual(["main", "interfacing", "lining", "contrast"]);
    expect(Engine.getUsedFabrics().map((f) => f.id)).toEqual(["main", "interfacing", "lining"]);
    expect(Engine.getGuessedPieceNames("lining")).toEqual(["Lining"]);
    expect(Engine.getGuessedPieceNames("main")).toEqual([]);
  });

  it("leaves hidden pieces out of the ones to review", () => {
    const { lining } = setUp();
    Engine.setLayerVisible(lining, false);
    expect(Engine.getGuessedPieceNames("lining")).toEqual([]);
    Engine.setLayerVisible(lining, true);
    expect(Engine.getGuessedPieceNames("lining")).toEqual(["Lining"]);
  });

  it("shows every fabric as a page beside the pattern, each with the copies its rows ask for", () => {
    setUp();
    Engine.syncLayoutCopies();
    // The pieces all stay shown, whichever fabric is being laid out.
    expect(visibleNames()).toEqual(["Front", "Lining", "Back"]);
    // A copy on the fabric for each piece to cut: Front is a pair on main, Back is one.
    expect(copiesOn("main")).toEqual(["Front", "Front", "Back"]);
    expect(copiesOn("interfacing")).toEqual(["Front"]);
    expect(copiesOn("lining")).toEqual(["Lining", "Lining"]);

    // Pages in a row to the right of the pattern, apart, in the fabrics' order.
    const pages = Engine.fabricPages();
    expect(pages.map((p) => p.fabric.id)).toEqual(["main", "interfacing", "lining"]);
    const patternRight = Math.max(...Engine.getPatternLayers().map((l) => Engine.getLayerContentBounds(l)!.right));
    expect(pages[0].rect.left).toBeGreaterThan(patternRight);
    expect(pages[1].rect.left).toBeGreaterThan(pages[0].rect.right);
    expect(pages[2].rect.left).toBeGreaterThan(pages[1].rect.right);
    // Each fabric's copies on its own page.
    for (const { fabric, rect } of pages) {
      for (const copy of Engine.layoutCopies().filter((c) => c.data.layoutFabric === fabric.id)) {
        expect(rect.contains(Engine.getLayerContentBounds(copy)!.center)).toBe(true);
      }
    }

    // Choosing another fabric doesn't change what's shown.
    Engine.setActiveFabric("lining");
    expect(Engine.activeFabric().id).toBe("lining");
    expect(copiesOn("main")).toEqual(["Front", "Front", "Back"]);

    // Hidden while tracing, and back again.
    Engine.settings.showFabrics = false;
    Engine.syncLayoutCopies();
    expect(Engine.layoutCopies()).toHaveLength(0);
    expect(Engine.fabricPages()).toHaveLength(0);
    Engine.settings.showFabrics = true;
  });

  it("keeps every piece in the saved pattern, and the copies out of it", () => {
    setUp();
    Engine.syncLayoutCopies();
    Engine.snapshotProject();
    expect(Engine.settings.paperJSON).toContain("Lining");
    expect(Engine.settings.paperJSON).not.toMatch(/"visible":false/);
    expect(Engine.settings.paperJSON).not.toContain("isLayoutCopy");
  });

  it("keeps the pieces where they are, and each fabric's copies where they were put", () => {
    const { front } = setUp();
    Engine.syncLayoutCopies();
    const pieceAt = Engine.getLayerContentBounds(front)!.topLeft.clone();
    const firstCopy = (fabric: string) => Engine.layoutCopies().find((c) => c.data.layoutFabric === fabric && c.data.layoutCopyOf === "Front" && c.data.layoutCopyIndex === 0)!;
    const at = (fabric: string) => Engine.getLayerContentBounds(firstCopy(fabric))!.topLeft.clone();
    firstCopy("main").translate(new scope.Point(-50, 300));
    firstCopy("interfacing").translate(new scope.Point(200, -20));
    const onMain = at("main");
    const onInterfacing = at("interfacing");

    Engine.syncLayoutCopies();
    expect(at("main").getDistance(onMain)).toBeLessThan(1);
    expect(at("interfacing").getDistance(onInterfacing)).toBeLessThan(1);
    // The piece itself never moved.
    expect(Engine.getLayerContentBounds(front)!.topLeft.getDistance(pieceAt)).toBeLessThan(1);
  });

  it("lays out and sums up one fabric at a time", () => {
    setUp();
    Engine.settings.activeTool = "select";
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
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    expect(marks.visible).toBe(true);
  });

  it("keeps fabric pages to the right of svgBounds and hidden pieces when layers are hidden or bust adjustment starts", () => {
    const { front, back } = setUp();
    Engine.settings.svgBounds = { x: 0, y: 0, width: 2200, height: 1000 };
    const initialOrigin = Engine.fabricOrigin();
    expect(initialOrigin.x).toBeGreaterThan(2200);

    // Hiding pieces on the right keeps the fabric page anchored past svgBounds and all pieces.
    back.visible = false;
    expect(Engine.fabricOrigin().x).toBe(initialOrigin.x);
    expect(Engine.fabricPages()[0].rect.left).toBe(initialOrigin.x);
    back.visible = true;

    // Starting a bust adjustment on a left-side piece hides other pieces without pulling fabricOrigin onto the canvas.
    front.activate();
    Engine.settings.activeLayerName = front.name;
    AlterEngine.startBustAdjustment();
    expect(back.visible).toBe(false);
    expect(Engine.fabricOrigin().x).toBeGreaterThanOrEqual(initialOrigin.x);
    expect(Engine.fabricPages()[0].rect.left).toBeGreaterThan(2200);
    AlterEngine.cancelAlteration();
  });
});
