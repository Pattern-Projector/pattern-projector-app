import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import * as AlterEngine from "./alter-engine";
import { readPatternBlock } from "@/lib/pattern-block";
import { listedPieces } from "./drawer-alterations";
import { renderEditDrawer } from "./drawer";
import { setCuttingOpener, setOpenCuttingPiece } from "./cutting";

describe("The order of the Pieces list", () => {
  let scope: paper.PaperScope;
  const names = () => listedPieces().map((l) => l.name);
  const layer = (name: string) => scope.project.layers.find((l) => l.name === name)!;
  const stacked = () => scope.project.layers.map((l) => l.name);
  const draw = (name: string, x: number) => {
    const piece = new scope.Layer({ name });
    new scope.Path.Rectangle({ point: [x, 0], size: [200, 300], strokeColor: "#000000", parent: piece });
  };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    scope.project.clear();
    ["Sleeve", "Back", "Front"].forEach((name, i) => draw(name, i * 250));
    Engine.settings.activeLayerName = "Front";
  });
  afterEach(() => {
    setCuttingOpener(null);
    setOpenCuttingPiece(null);
    AlterEngine.cancelAlteration();
    scope.project.clear();
    document.body.replaceChildren();
  });

  it("is the top piece first until it's changed", () => {
    expect(names()).toEqual(["Front", "Back", "Sleeve"]);
  });

  it("moves a piece in the list and not on the pattern", () => {
    expect(Engine.listPieceBefore(layer("Sleeve"), layer("Front"))).toBe(true);
    expect(names()).toEqual(["Sleeve", "Front", "Back"]);
    expect(Engine.listPieceBefore(layer("Sleeve"), null)).toBe(true);
    expect(names()).toEqual(["Front", "Back", "Sleeve"]);
    expect(Engine.listPieceBefore(layer("Sleeve"), null)).toBe(false);
    expect(stacked()).toEqual(["Sleeve", "Back", "Front"]);
  });

  it("keeps a renamed piece's place, and puts a new piece at the top", () => {
    Engine.listPieceBefore(layer("Sleeve"), layer("Back"));
    Engine.renamePiece(layer("Sleeve"), "Cuff");
    draw("Pocket", 800);
    expect(names()).toEqual(["Pocket", "Front", "Cuff", "Back"]);
  });

  it("keeps a piece's place while it's altered, after, and when that's undone", () => {
    Engine.listPieceBefore(layer("Front"), null);
    AlterEngine.startAlteration("slash_spread", "lengthen");
    expect(names()[2]).toBe("Front (Altered)");
    AlterEngine.alterState.spreadAmount = 1;
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
    expect(names()).toEqual(["Back", "Sleeve", "Front (Altered)"]);
    Engine.listPieceBefore(layer("Front (Altered)"), layer("Sleeve"));
    AlterEngine.revertAlteration(layer("Front (Altered)"));
    expect(names()).toEqual(["Back", "Front", "Sleeve"]);
  });

  it("is saved with the pattern", () => {
    Engine.listPieceBefore(layer("Sleeve"), layer("Front"));
    expect(readPatternBlock(Engine.exportSVG())?.edit?.pieceOrder).toEqual(["Sleeve", "Front", "Back"]);
    expect(Engine.readPieceOrder(["Sleeve", 3])).toEqual(["Sleeve"]);
    expect(Engine.readPieceOrder("Sleeve")).toBeNull();
  });

  describe("in the drawer", () => {
    const list = () => [...document.querySelectorAll<HTMLElement>(".edit-pieces > *")].map((r) => r.dataset.listPiece);
    const show = () => document.body.replaceChildren(renderEditDrawer({ refresh: show, refreshCanvas: () => {} }));
    const grip = (name: string) => document.querySelector<HTMLElement>(`[data-list-piece="${name}"] .edit-piece-grip`)!;

    it("has a grip on each row, which the arrow keys move", () => {
      show();
      grip("Front").focus();
      grip("Front").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      expect(list()).toEqual(["Back", "Front", "Sleeve"]);
      expect(document.activeElement).toBe(grip("Front"));
      grip("Front").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      expect(list()).toEqual(["Front", "Back", "Sleeve"]);
    });

    const row = (name: string) => document.querySelector<HTMLElement>(`.edit-piece[data-list-piece="${name}"]`)!;
    const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    const isOpen = (name: string) => row(name).getAttribute("aria-expanded") === "true";

    it("goes from row to row with Up and Down, selecting and opening each", () => {
      Engine.settings.activeTool = "select";
      Engine.setPiecePicked(false);
      setCuttingOpener((name) => {
        setOpenCuttingPiece(name);
        show();
      });
      show();
      row("Front").click();
      expect(document.activeElement).toBe(row("Front"));
      expect(isOpen("Front")).toBe(true);
      press("ArrowDown");
      expect(document.activeElement).toBe(row("Back"));
      expect([isOpen("Front"), isOpen("Back")]).toEqual([false, true]);
      expect(Engine.getActiveLayer()!.name).toBe("Back");
      expect(Engine.isPiecePicked()).toBe(true);
      // Going past a piece doesn't review it. Its dot does.
      expect(Engine.getCutting(layer("Back")).confirmed).toBe(false);
      row("Back").querySelector<HTMLElement>(".edit-piece-guessed")!.click();
      expect(Engine.getCutting(layer("Back")).confirmed).toBe(true);
      expect(isOpen("Back")).toBe(true);
      row("Back").focus();
      press("ArrowUp");
      press("ArrowUp");
      expect(document.activeElement).toBe(row("Front"));
    });

    it("lets go of a piece that's hidden, with nothing left drawn round it", () => {
      Engine.settings.activeTool = "select";
      layer("Front").activate();
      Engine.setPiecePicked(true);
      Engine.updateLayoutSelectionBoxes();
      expect(scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isPieceHighlight }).length).toBeGreaterThan(0);
      Engine.setLayerVisible(layer("Front"), false);
      expect(Engine.isPiecePicked()).toBe(false);
      expect(scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isPieceHighlight })).toHaveLength(0);
    });

    it("moves a row that's dragged, and undoes it", () => {
      Engine.resetHistory();
      Engine.pushHistory();
      show();
      // Rows 40 tall, one after another in the page's order.
      const place = (row: Element) => [...row.parentElement!.children].indexOf(row) * 40;
      for (const row of document.querySelectorAll<HTMLElement>(".edit-pieces > *")) {
        Object.defineProperty(row, "offsetHeight", { value: 40 });
        row.getBoundingClientRect = () => {
          const shift = Number(/translateY\((-?[\d.]+)px\)/.exec(row.style.transform)?.[1] ?? 0);
          return new DOMRect(0, place(row) + shift, 200, 40);
        };
      }
      const send = (on: EventTarget, type: string, clientY: number) => on.dispatchEvent(new PointerEvent(type, { clientY, pointerId: 1, button: 0, bubbles: true }));
      send(grip("Front"), "pointerdown", 20);
      send(window, "pointermove", 110);
      expect(list()).toEqual(["Back", "Sleeve", "Front"]);
      send(window, "pointerup", 110);
      expect(names()).toEqual(["Back", "Sleeve", "Front"]);
      Engine.undo();
      expect(names()).toEqual(["Front", "Back", "Sleeve"]);
    });

    it("has no grips while a piece is altered", () => {
      AlterEngine.startAlteration("slash_spread");
      show();
      expect(document.querySelector(".edit-piece-grip")).toBeNull();
    });
  });
});
