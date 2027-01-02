import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import * as AlterEngine from "./alter-engine";
import { importInitialSvg } from "./import-initial";
import { deletePieceLayer } from "./delete";
import { readHiddenInSvgText, setHiddenInSvgText } from "@/lib/pattern-layers";
import { sizeStyleKeyOf } from "./engine/size-outlines";
import { renderEditDrawer, selectDrawerTab } from "./drawer";
import "./alterations/blend-sizes";

vi.mock("@/worker/svg-processor", () => ({ inlineStyles: (svg: string) => svg }));

/** Two pieces with sizes 4 and 5. The pattern shows 4, and the sleeve shows 5. */
describe("Layers a piece shows for itself", () => {
  let scope: paper.PaperScope;
  const FIVE = { s4: false, s5: true };
  const piece = (name: string) => scope.project.layers.find((l) => l.name === name)!;
  const isLine = (i: paper.Item) => i.className === "Path" && typeof i.data?.layer === "string" && !i.data?.isHelper;
  const sizesIn = (item: paper.Item) => [...new Set(item.getItems({ match: (i: paper.Item) => isLine(i) && i.visible }).map((i) => i.data.layer))];
  const shownOn = (name: string) => sizesIn(piece(name));
  const addPiece = (name: string, x: number) => {
    const layer = new scope.Layer({ name });
    for (const [id, size] of [["s4", 200], ["s5", 240]] as const) {
      new scope.Path.Rectangle({ point: [x, 100], size: [size, size * 2], strokeColor: "black", data: { layer: id }, parent: layer });
    }
    return layer;
  };
  const pick = (name: string) => {
    piece(name).activate();
    Engine.settings.activeLayerName = name;
  };
  /** As saving does in the app (it needs a pattern open from the library). */
  const settle = () => {
    Engine.snapshotProject();
    Engine.commitHistory();
  };
  const openAgain = async (svg: string) => {
    scope.project.clear();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    await importInitialSvg(svg, "Dress.svg", { onRasterLoad: () => {}, onOpened: () => {} });
  };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 800));
    Engine.setPaperScope(scope);
    Engine.settings.patternLayers = [{ id: "s4", name: "Size 4", visible: true }, { id: "s5", name: "Size 5", visible: false }];
    addPiece("Sleeve", 0);
    addPiece("Skirt", 400);
    Engine.settings.pieceLayers = { Sleeve: { ...FIVE } };
    Engine.showPatternLayers();
    pick("Sleeve");
    Engine.resetHistory();
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("show on that piece only", () => {
    expect(shownOn("Sleeve")).toEqual(["s5"]);
    expect(shownOn("Skirt")).toEqual(["s4"]);
  });

  it("are there when the pattern is saved and opened again", async () => {
    const svg = Engine.exportSVG();
    expect(readHiddenInSvgText(svg).pieceLayers).toEqual({ Sleeve: FIVE });
    await openAgain(svg);
    expect(shownOn("Sleeve")).toEqual(["s5"]);
    expect(shownOn("Skirt")).toEqual(["s4"]);
    expect(readHiddenInSvgText(Engine.exportSVG()).pieceLayers).toEqual({ Sleeve: FIVE });
  });

  it("are brought up to date with what was changed in Project", () => {
    const svg = Engine.exportSVG();
    Engine.showAsInSvg(setHiddenInSvgText(svg, "layer", Engine.settings.patternLayers!, { Skirt: FIVE }));
    expect(shownOn("Sleeve")).toEqual(["s4"]);
    expect(shownOn("Skirt")).toEqual(["s5"]);
  });

  it("stay with a piece that's renamed, and come back with its old name", () => {
    Engine.pushHistory();
    Engine.renamePiece(piece("Sleeve"), "Cap sleeve");
    settle();
    Engine.showPatternLayers();
    expect(shownOn("Cap sleeve")).toEqual(["s5"]);
    Engine.undo();
    expect(shownOn("Sleeve")).toEqual(["s5"]);
    expect(Engine.settings.pieceLayers).toEqual({ Sleeve: FIVE });
  });

  it("go with a piece that's deleted, and come back with it", () => {
    deletePieceLayer(piece("Sleeve"));
    settle();
    expect(Engine.settings.pieceLayers).toEqual({});
    Engine.undo();
    expect(shownOn("Sleeve")).toEqual(["s5"]);
  });

  it("aren't changed by undoing something else", () => {
    Engine.pushHistory();
    piece("Skirt").translate(new scope.Point(10, 0));
    settle();
    Engine.settings.pieceLayers = { Skirt: { ...FIVE } };
    Engine.undo();
    expect(shownOn("Sleeve")).toEqual(["s4"]);
    expect(shownOn("Skirt")).toEqual(["s5"]);
  });

  it("are the same on a duplicate", () => {
    Engine.setPiecePicked(true);
    Engine.duplicateSelection();
    Engine.showPatternLayers();
    expect(shownOn("Sleeve 2")).toEqual(["s5"]);
  });

  it("are the sizes an alteration works on, and stay on the piece it makes", async () => {
    AlterEngine.startAlteration("slash_spread");
    const working = piece(AlterEngine.alterState.alteredLayerName!);
    expect(AlterEngine.onLargestSize()).toBe(false);
    expect(Engine.hiddenLayersOn(working)).toEqual(new Set(["s4"]));
    const before = working.getItems({ match: isLine }).find((i) => i.data.layer === "s4")!.bounds.clone();
    // Across the piece, from side to side.
    AlterEngine.performSlash(new scope.Point(-20, 300), new scope.Point(260, 300), []);
    AlterEngine.applySpread(1);
    AlterEngine.commitAlteration();
    Engine.showPatternLayers();

    const altered = scope.project.layers.find((l) => AlterEngine.alterationSteps(l).length > 0)!;
    const bounds = (size: string) => altered.getItems({ match: isLine }).find((i) => i.data.layer === size)!.bounds;
    expect(bounds("s5").height).toBeGreaterThan(480);
    expect(bounds("s4").height).toBeCloseTo(before.height, 3);
    expect(sizesIn(altered)).toEqual(["s5"]);

    // The piece it started from is saved with it, and shows the same if the alteration is taken off.
    const { name } = altered;
    await openAgain(Engine.exportSVG());
    expect(shownOn(name)).toEqual(["s5"]);
    expect(Engine.settings.pieceLayers).toEqual({ Sleeve: FIVE, [name]: FIVE });
  });

  it("are the sizes offered for grading between", () => {
    pick("Skirt");
    Engine.settings.patternLayers!.forEach((l) => (l.visible = true));
    Engine.settings.pieceLayers = { Skirt: { s4: true, s5: false } };
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.blendSizeChoices().map((s) => s.id)).toEqual(["s4"]);
  });

  it("show on the piece's copies on a fabric, and are saved for them", () => {
    for (const name of ["Sleeve", "Skirt"]) piece(name).data = { cutInfo: { count: 1, raw: "" } };
    Engine.settings.fabrics.forEach((f) => Object.assign(f, { laidOut: true, width: 45, unit: "in" }));
    Engine.syncLayoutCopies();
    Engine.autofitPieces();
    Engine.showPatternLayers();
    const copyOf = (name: string) => Engine.layoutCopies().find((c) => c.data.layoutCopyOf === name)!;
    expect(sizesIn(copyOf("Sleeve"))).toEqual(["s5"]);
    expect(sizesIn(copyOf("Skirt"))).toEqual(["s4"]);

    const svg = new DOMParser().parseFromString(Engine.exportSVG(), "image/svg+xml");
    const hides = svg.querySelector("style#pp-layer-visibility")!.textContent!.split("{")[0];
    const shown = Array.from(svg.querySelectorAll("use")).filter((u) => !u.matches(hides)).map((u) => [u.getAttribute("data-copy-of"), u.getAttribute("data-layer")]);
    expect(shown.sort()).toEqual([["Skirt", "s4"], ["Sleeve", "s5"]]);
  });

  describe("in the Layers tab", () => {
    let drawer: HTMLElement;
    const draw = () => {
      drawer = renderEditDrawer({ refresh: draw, refreshCanvas: () => {} });
      document.body.replaceChildren(drawer);
    };
    const open = (tab: "pieces" | "layers") => {
      selectDrawerTab(tab);
      draw();
    };
    const chips = () => Array.from(drawer.querySelectorAll<HTMLElement>(".edit-drawer-layers .layer-chip"));
    const showing = () => chips().filter((c) => c.classList.contains("active")).map((c) => c.textContent);
    const press = (name: string) => chips().find((c) => c.textContent === name)!.click();
    const menu = () => drawer.querySelector<HTMLElement>(".layers-piece-picker .dropdown-trigger");
    const picked = () => menu()?.querySelector(".layers-piece-name")?.textContent;
    const choose = (name: string) => {
      menu()!.click();
      Array.from(document.querySelectorAll<HTMLElement>(".layers-piece-menu .dropdown-item")).find((i) => i.textContent!.startsWith(name))!.click();
    };

    beforeEach(() => open("pieces"));
    afterEach(() => open("pieces"));

    it("opens on the piece being worked on if it has its own, and otherwise on all of them", () => {
      open("layers");
      expect(picked()).toBe("Sleeve");
      expect(showing()).toEqual(["Size 5"]);
      open("pieces");
      pick("Skirt");
      open("layers");
      expect(picked()).toBe("All pieces");
      expect(showing()).toEqual(["Size 4"]);
    });

    it("stays on the piece chosen while the tab is open", () => {
      open("layers");
      choose("All pieces");
      expect(picked()).toBe("All pieces");
      choose("Skirt");
      draw();
      expect(picked()).toBe("Skirt");
    });

    it("changes only the piece picked, and saves it", () => {
      open("layers");
      choose("Skirt");
      press("Size 5");
      expect(shownOn("Skirt")).toEqual(["s4", "s5"]);
      expect(shownOn("Sleeve")).toEqual(["s5"]);
      expect(Engine.settings.patternLayers!.map((l) => l.visible)).toEqual([true, false]);
      expect(readHiddenInSvgText(Engine.exportSVG()).pieceLayers.Skirt).toEqual({ s4: true, s5: true });
      choose("Match all");
      expect(shownOn("Skirt")).toEqual(["s4"]);
    });

    it("shows and hides everything on the piece picked", () => {
      open("layers");
      const all = () => drawer.querySelector<HTMLElement>(".edit-drawer-action-trailing")!.click();
      all();
      expect(shownOn("Sleeve")).toEqual(["s4", "s5"]);
      all();
      expect(shownOn("Sleeve")).toEqual([]);
      expect(shownOn("Skirt")).toEqual(["s4"]);
    });

    it("changes the piece an alteration started from with it, and keeps it when that's cancelled", () => {
      AlterEngine.startAlteration("slash_spread");
      const working = AlterEngine.alterState.alteredLayerName!;
      Engine.settings.activeLayerName = working;
      open("layers");
      choose(working);
      choose("Match all");
      expect(shownOn(working)).toEqual(["s4"]);
      AlterEngine.cancelAlteration();
      Engine.showPatternLayers();
      expect(shownOn("Sleeve")).toEqual(["s4"]);
    });

    /** The same pattern with no layers: its sizes are drawn in different lines. */
    const sizesByLineStyle = () => {
      Engine.settings.patternLayers = [];
      Engine.settings.pieceLayers = {};
      scope.project.getItems({ match: (i: paper.Item) => i.className === "Path" }).forEach((i) => {
        i.strokeWidth = i.data.layer === "s4" ? 1 : 3;
        i.strokeColor = new scope.Color(0, 0, 0);
        // As an imported line, and each size round the last.
        i.strokeScaling = false;
        if (i.data.layer === "s5") i.position = i.position.subtract(new scope.Point(20, 40));
        i.data = {};
        i.visible = true;
      });
      Engine.settings.styleSizes = piece("Skirt").children.map((c) => sizeStyleKeyOf(c)!);
      Engine.resetHistory();
    };

    it("gives sizes told apart by line style layers when one is hidden on a piece, until that's undone", () => {
      sizesByLineStyle();
      open("layers");
      expect(showing()).toEqual(["Size 1", "Size 2"]);
      choose("Skirt");
      press("Size 2");
      settle();
      expect(showing()).toEqual(["Size 1"]);
      expect(shownOn("Skirt")).toHaveLength(1);
      expect(shownOn("Sleeve")).toHaveLength(2);
      expect(Engine.settings.patternLayers!.every((l) => l.visible)).toBe(true);
      Engine.undo();
      draw();
      expect(showing()).toEqual(["Size 1", "Size 2"]);
      expect(Engine.settings.pieceLayers).toEqual({});
      Engine.redo();
      draw();
      expect(shownOn("Skirt")).toHaveLength(1);
      expect(shownOn("Sleeve")).toHaveLength(2);
    });

    describe("holding a size", () => {
      const hold = (name: string) => {
        vi.useFakeTimers();
        const chip = chips().find((c) => c.textContent === name)!;
        chip.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
        vi.advanceTimersByTime(600);
        // Not drawn again until it's let go.
        expect(chip.isConnected).toBe(true);
        chip.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
        // The click that ends the hold lands on the chip drawn in its place.
        press(name);
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
      };

      it("shows it in place of the other sizes, and leaves the other layers", () => {
        Engine.settings.patternLayers!.push({ id: "n", name: "Notches", visible: true });
        open("layers");
        choose("All pieces");
        hold("Size 5");
        expect(showing()).toEqual(["Size 5", "Notches"]);
        expect(shownOn("Skirt")).toEqual(["s5"]);
        hold("Size 5");
        expect(showing()).toEqual(["Size 5", "Notches"]);
        expect(chips().find((c) => c.textContent === "Notches")!.title).toBe("");
      });

      it("does it on the piece picked only", () => {
        open("layers");
        choose("Sleeve");
        hold("Size 4");
        expect(shownOn("Sleeve")).toEqual(["s4"]);
        hold("Size 5");
        expect(shownOn("Sleeve")).toEqual(["s5"]);
        expect(shownOn("Skirt")).toEqual(["s4"]);
      });

      it("gives sizes told apart by line style layers, until that's undone", () => {
        sizesByLineStyle();
        open("layers");
        choose("All pieces");
        hold("Size 2");
        settle();
        expect(showing()).toEqual(["Size 2"]);
        expect(shownOn("Skirt")).toHaveLength(1);
        Engine.undo();
        draw();
        expect(showing()).toEqual(["Size 1", "Size 2"]);
      });
    });

    it("has no menu when no piece is on a layer", () => {
      scope.project.getItems({ match: (i: paper.Item) => !!i.data?.layer }).forEach((i) => (i.data = {}));
      open("layers");
      expect(menu()).toBeNull();
      expect(chips()).toHaveLength(2);
    });
  });
});
