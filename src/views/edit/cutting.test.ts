import { describe, it, expect, beforeEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { describeCutting, getOpenCuttingPiece, handleCuttingTap, openCuttingAt, renderCuttingChoices, renderCuttingEditor, setCuttingOpener, setOpenCuttingPiece } from "./cutting";

describe("Edit View: a piece's cutting, while laying out", () => {
  let scope: paper.PaperScope;
  const redraw = { refresh: vi.fn(), refreshCanvas: vi.fn() };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(scope);
    scope.project.clear();
    Engine.setFocusHidden([]);
    setOpenCuttingPiece(null);
    setCuttingOpener(null);
    redraw.refresh.mockClear();
    redraw.refreshCanvas.mockClear();
  });

  function addPiece(name: string, x: number, cutInfo?: object) {
    const layer = new scope.Layer({ name });
    if (cutInfo) layer.data = { cutInfo };
    new scope.Path.Rectangle({ from: [x, 100], to: [x + 200, 500], strokeColor: "#000" });
    const grain = new scope.Group({ data: { isGrainline: true, grainlineArrows: "both" } });
    grain.addChild(new scope.Path.Line({ from: [x + 100, 120], to: [x + 100, 480], strokeColor: "#000" }));
    return layer;
  }
  const editor = (piece: paper.Layer) => {
    const el = renderCuttingEditor(piece, redraw);
    document.body.replaceChildren(el);
    return el;
  };

  it("sums up a piece's cutting, and says when it's a guess", () => {
    const sleeve = addPiece("Sleeve", 100, { count: 2, raw: "Cut 2" });
    expect(describeCutting(sleeve)).toEqual({ text: "2 Main", guessed: true });
    Engine.setCutting(sleeve, { rows: [], confirmed: true });
    expect(describeCutting(sleeve)).toEqual({ text: "Left out", guessed: false });
  });

  it("doesn't count Leftovers or Markings as pieces to cut", () => {
    const leftovers = new scope.Layer({ name: "Leftovers" });
    const marks = new scope.Layer({ name: "Markings", data: { isMarkings: true } });
    for (const l of [leftovers, marks]) {
      expect(Engine.isCutPiece(l)).toBe(false);
      expect(Engine.getCutting(l)).toEqual({ rows: [], confirmed: true });
    }
    // Even if something was kept for it before
    Engine.setCutting(leftovers, { rows: [{ fabric: "main", count: 1, onFold: false }], confirmed: true });
    expect(Engine.getCutting(leftovers).rows).toEqual([]);
  });

  it("is open only while laying out", () => {
    addPiece("Front", 100);
    Engine.settings.activeTool = "layout";
    openCuttingAt("Front");
    expect(getOpenCuttingPiece()?.name).toBe("Front");
    Engine.settings.activeTool = "select";
    expect(getOpenCuttingPiece()).toBeNull();
  });

  it("changes the count and the fold, adds a fabric and takes a row away; each change is the person's", () => {
    const sleeve = addPiece("Sleeve", 100, { count: 2, raw: "Cut 2" });
    Engine.settings.activeTool = "layout";
    expect(editor(sleeve).querySelector(".edit-cutting-source")?.textContent).toBe("From the pattern: Cut 2");
    const count = editor(sleeve).querySelector<HTMLInputElement>(".edit-cutting-count input")!;
    count.value = "3";
    count.dispatchEvent(new Event("input"));
    count.dispatchEvent(new Event("change"));
    expect(Engine.getCutting(sleeve).rows[0].count).toBe(3);
    expect(Engine.getCutting(sleeve).confirmed).toBe(true);
    editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-fold")!.click();
    expect(Engine.getCutting(sleeve).rows[0].onFold).toBe(true);
    expect(editor(sleeve).querySelector(".edit-cutting-pick-fold")).not.toBeNull();
    editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-add")!.click();
    expect(Engine.getCutting(sleeve).rows.map((r) => r.fabric)).toEqual(["main", "contrast"]);
    expect(Engine.settings.fabrics.map((f) => f.id)).toContain("contrast");
    editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-remove")!.click();
    editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-remove")!.click();
    expect(Engine.getCutting(sleeve).rows).toHaveLength(0);
    expect(editor(sleeve).querySelector(".edit-cutting-left-out")).not.toBeNull();
  });

  it("keeps a right guess with Looks right, and opens the next guess", () => {
    const front = addPiece("Front", 100, { count: 1, onFold: true, raw: "Cut 1 on fold" });
    const back = addPiece("Back", 400, { count: 2, raw: "" });
    Engine.settings.activeTool = "layout";
    setOpenCuttingPiece("Front");
    editor(front).querySelector<HTMLButtonElement>(".edit-cutting-confirm")!.click();
    expect(Engine.getCutting(front)).toMatchObject({ confirmed: true, rows: [{ fabric: "main", count: 1, onFold: true }] });
    // The guessed fold is kept as the fold
    expect(Engine.isFoldPicked(front)).toBe(true);
    expect(getOpenCuttingPiece()).toBe(back);
    expect(editor(front).querySelector(".edit-cutting-confirm")).toBeNull();
    editor(back).querySelector<HTMLButtonElement>(".edit-cutting-confirm")!.click();
    expect(getOpenCuttingPiece()).toBeNull();
  });

  it("shows the fabric's name in its menu", () => {
    const sleeve = addPiece("Sleeve", 100, { count: 2, raw: "" });
    const menu = editor(sleeve).querySelector(".edit-cutting-fabric")!;
    expect(menu.querySelector(".dropdown-label")?.textContent).toBe("Main");
  });

  it("makes a tapped side of the open piece the fold and a line inside it the grainline", () => {
    const front = addPiece("Front", 100, { count: 1, onFold: true, raw: "" });
    new scope.Path.Line({ from: [150, 300], to: [250, 300], strokeColor: "#000", parent: front });
    Engine.settings.activeTool = "layout";
    const onChange = vi.fn();
    // Nothing open: taps aren't for lines
    expect(handleCuttingTap(new scope.Point(300, 300), 1, onChange)).toBe(false);
    setOpenCuttingPiece("Front");
    expect(handleCuttingTap(new scope.Point(300, 300), 1, onChange)).toBe(true);
    expect(Math.round(Engine.getFoldEdge(front)!.a.x)).toBe(300);
    expect(Engine.isFoldPicked(front)).toBe(true);
    expect(handleCuttingTap(new scope.Point(200, 301), 1, onChange)).toBe(true);
    const grain = Engine.getGrainline(front)!;
    expect(Math.round(grain.a.y)).toBe(300);
    expect(grain.guessed).toBe(false);
    expect(handleCuttingTap(new scope.Point(900, 900), 1, onChange)).toBe(false);
  });

  it("takes the outline's sides as the fold only while something is cut on the fold", () => {
    const sleeve = addPiece("Sleeve", 100, { count: 2, raw: "" });
    expect(Engine.findLineAt(sleeve, new scope.Point(300, 300), 10)).toBeNull();
  });

  it("draws the open piece's lines as helpers, and not twice", () => {
    addPiece("Front", 100, { count: 1, onFold: true, raw: "" });
    Engine.settings.activeTool = "layout";
    setOpenCuttingPiece("Front");
    const host = new scope.Group();
    const count = () => host.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoice }).length;
    renderCuttingChoices(host);
    const n = count();
    expect(n).toBeGreaterThan(0);
    renderCuttingChoices(host);
    expect(count()).toBe(n);
    setOpenCuttingPiece(null);
    renderCuttingChoices(host);
    expect(count()).toBe(0);
  });
});
