import { describe, it, expect, beforeEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { renderCheckCard, handleCheckTap, handleCheckKey, renderCheckChoices, type CheckActions } from "./check-pieces";

describe("Edit View: Check pieces", () => {
  let scope: paper.PaperScope;
  const calls = { refresh: 0, canvas: 0, close: 0, fit: 0 };
  const actions: CheckActions = {
    refresh: () => calls.refresh++,
    refreshCanvas: () => calls.canvas++,
    close: () => {
      calls.close++;
      Engine.settings.activeTool = Engine.stopCheckPieces();
    },
    fit: () => calls.fit++,
  };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    Object.assign(calls, { refresh: 0, canvas: 0, close: 0, fit: 0 });
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(scope);
    scope.project.clear();
    Engine.setFocusHidden([]);
  });

  function addPiece(name: string, x: number, cutInfo?: object) {
    const layer = new scope.Layer({ name });
    if (cutInfo) layer.data = { cutInfo };
    new scope.Path.Rectangle({ from: [x, 100], to: [x + 200, 500], strokeColor: "#000" });
    const grain = new scope.Group({ data: { isGrainline: true, grainlineArrows: "both" } });
    grain.addChild(new scope.Path.Line({ from: [x + 100, 120], to: [x + 100, 480], strokeColor: "#000" }));
    return layer;
  }

  const start = (at = 0) => {
    Engine.settings.activeTool = "select";
    Engine.startCheckPieces(Engine.getCheckablePieceNames(), at);
    Engine.settings.activeTool = "check";
  };
  const hiddenNames = () => scope.project.layers.filter((l) => !l.visible).map((l) => l.name);

  it("shows one piece at a time and puts the others back afterwards", () => {
    addPiece("Front", 100);
    addPiece("Back", 400);
    start(0);
    expect(Engine.isCheckingPieces()).toBe(true);
    expect(Engine.getCheckProgress()).toMatchObject({ index: 0, total: 2 });
    Engine.syncCheckFocus();
    expect(hiddenNames()).toEqual(["Back"]);

    expect(Engine.stepCheckPiece(1)).toBe(true);
    Engine.syncCheckFocus();
    expect(Engine.getCheckedPiece()?.name).toBe("Back");
    expect(hiddenNames()).toEqual(["Front"]);
    expect(Engine.stepCheckPiece(1)).toBe(false);

    Engine.settings.activeTool = Engine.stopCheckPieces();
    expect(hiddenNames()).toEqual([]);
    expect(Engine.isCheckingPieces()).toBe(false);
  });

  it("hides the other pieces only on screen, not in the saved pattern", () => {
    addPiece("Front", 100);
    addPiece("Back", 400);
    start(0);
    Engine.syncCheckFocus();
    Engine.snapshotProject();
    expect(JSON.parse(Engine.settings.paperJSON as string)).toBeTruthy();
    // The hidden piece is in the saved pattern, shown.
    expect(Engine.settings.paperJSON).toContain("Back");
    expect(Engine.settings.paperJSON).not.toMatch(/"visible":false/);
    expect(hiddenNames()).toEqual(["Back"]);
  });

  it("steps through a split pattern and confirms two pieces", () => {
    addPiece("Front", 100, { count: 1, onFold: true, raw: "Cut 1 on fold" });
    addPiece("Sleeve", 400, { count: 2, raw: "Cut 2" });
    start(0);
    const confirm = () => document.body.querySelector<HTMLButtonElement>(".edit-check-confirm")!;
    const show = () => {
      const card = renderCheckCard(actions)!;
      document.body.replaceChildren(card);
      return card;
    };
    let card = show();
    expect(card.querySelector(".edit-check-name")?.textContent).toBe("Front");
    expect(card.querySelector(".edit-check-progress")?.textContent).toBe("1 of 2");
    expect(card.querySelector(".edit-check-pick-fold")).not.toBeNull();
    confirm().click();
    expect(Engine.getCheckedPiece()?.name).toBe("Sleeve");
    card = show();
    expect(card.querySelector(".edit-check-progress")?.textContent).toBe("2 of 2");
    expect(confirm().textContent).toContain("Done");
    confirm().click();
    expect(calls.close).toBe(1);
    expect(Engine.getCutting(scope.project.layers.find((l) => l.name === "Front")!).confirmed).toBe(true);
    expect(Engine.getCutting(scope.project.layers.find((l) => l.name === "Sleeve")!).confirmed).toBe(true);
  });

  it("changes the count and the fold, and takes a row away", () => {
    const sleeve = addPiece("Sleeve", 100, { count: 2, raw: "Cut 2" });
    start(0);
    const show = () => {
      const card = renderCheckCard(actions)!;
      document.body.replaceChildren(card);
      return card;
    };
    show().querySelector<HTMLButtonElement>(".edit-check-more")!.click();
    expect(Engine.getCutting(sleeve).rows[0].count).toBe(3);
    expect(Engine.getCutting(sleeve).confirmed).toBe(true);
    show().querySelector<HTMLButtonElement>(".edit-check-fold")!.click();
    expect(Engine.getCutting(sleeve).rows[0].onFold).toBe(true);
    show().querySelector<HTMLButtonElement>(".edit-check-remove")!.click();
    expect(Engine.getCutting(sleeve).rows).toHaveLength(0);
    expect(show().querySelector(".edit-check-left-out")).not.toBeNull();
  });

  it("makes a tapped side the fold and a tapped inside line the grainline", () => {
    const front = addPiece("Front", 100, { count: 1, onFold: true, raw: "" });
    new scope.Path.Line({ from: [150, 300], to: [250, 300], strokeColor: "#000", parent: front });
    start(0);
    // The right side is a straight outline side, so it can be the fold.
    expect(handleCheckTap(new scope.Point(300, 300), 1, () => {})).toBe(true);
    const fold = Engine.getFoldEdge(front)!;
    expect(Math.round(fold.a.x)).toBe(300);
    expect(Engine.isFoldPicked(front)).toBe(true);

    expect(handleCheckTap(new scope.Point(200, 301), 1, () => {})).toBe(true);
    const grain = Engine.getGrainline(front)!;
    expect(Math.round(grain.a.y)).toBe(300);
    expect(grain.guessed).toBe(false);
    // Nothing there
    expect(handleCheckTap(new scope.Point(900, 900), 1, () => {})).toBe(false);
  });

  it("takes the outline sides as the fold only while something is cut on the fold", () => {
    const sleeve = addPiece("Sleeve", 100, { count: 2, raw: "" });
    start(0);
    expect(Engine.findLineAt(sleeve, new scope.Point(300, 300), 10)).toBeNull();
  });

  it("draws the choices on the canvas as helpers, and not twice", () => {
    addPiece("Front", 100, { count: 1, onFold: true, raw: "" });
    start(0);
    const host = new scope.Group();
    renderCheckChoices(host);
    const n = host.getItems({ match: (i: paper.Item) => !!i.data?.isCheckChoice }).length;
    expect(n).toBeGreaterThan(0);
    renderCheckChoices(host);
    expect(host.getItems({ match: (i: paper.Item) => !!i.data?.isCheckChoice }).length).toBe(n);
  });

  it("leaves with Escape and confirms with Enter", () => {
    addPiece("Front", 100, { count: 1, raw: "" });
    addPiece("Back", 400, { count: 1, raw: "" });
    start(0);
    expect(handleCheckKey(new KeyboardEvent("keydown", { key: "Enter" }), actions)).toBe(true);
    expect(Engine.getCheckedPiece()?.name).toBe("Back");
    expect(handleCheckKey(new KeyboardEvent("keydown", { key: "Escape" }), actions)).toBe(true);
    expect(calls.close).toBe(1);
    expect(handleCheckKey(new KeyboardEvent("keydown", { key: "Enter" }), actions)).toBe(false);
  });
});

describe("Edit View: the chip by a traced piece", () => {
  it("shows while a traced piece's cutting is a guess, opens Check pieces on a tap, and goes once confirmed", async () => {
    const { renderCutChips, handleCutChipTap, setCheckOpener } = await import("./check-pieces");
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(scope);
    scope.project.clear();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    Engine.settings.activeTool = "select";
    const traced = new scope.Layer({ name: "Collar", data: { madeByTrace: true } });
    new scope.Path.Rectangle({ from: [100, 100], to: [300, 300], strokeColor: "#000" });
    const drawn = new scope.Layer({ name: "Drawn" });
    new scope.Path.Rectangle({ from: [500, 100], to: [700, 300], strokeColor: "#000" });
    const host = new scope.Group();
    renderCutChips(host);
    const chips = host.getItems({ match: (i: paper.Item) => !!i.data?.isCutChip });
    expect(chips.length).toBe(2); // frame and text, for the traced piece only
    expect(chips.some((c) => (c as paper.PointText).content === "Cut 1 · Main")).toBe(true);

    const opened = vi.fn();
    setCheckOpener(opened);
    const text = chips.find((c) => c.className === "PointText")!;
    expect(handleCutChipTap(text.bounds.center)).toBe(true);
    expect(opened).toHaveBeenCalledWith("Collar");
    expect(handleCutChipTap(new scope.Point(900, 900))).toBe(false);

    Engine.setCutting(traced, { ...Engine.getCutting(traced), confirmed: true });
    renderCutChips(host);
    expect(host.getItems({ match: (i: paper.Item) => !!i.data?.isCutChip })).toHaveLength(0);
    expect(drawn.name).toBe("Drawn");
    setCheckOpener(null);
  });
});
