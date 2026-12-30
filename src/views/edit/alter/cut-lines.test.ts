import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { deletePieceLayer } from "../delete";
import { alterationUi } from "../alterations";
import { hintCutLines } from "../alterations/cut-lines";
import type { EditActions } from "../toolbar";
import { importInitialSvg } from "../import-initial";

vi.mock("@/worker/svg-processor", () => ({ inlineStyles: (svg: string) => svg }));

const P = (x: number, y: number) => new paper.Point(x, y);

/**
 * A leg 960 wide and 1920 tall, in four lines, its hem a curve. Inside it: a second waist 100 down,
 * capri (1500 down) and shorts (1000 down) lines, a pocket, and a mark and a label near the hem.
 */
describe("Choose cut lines", () => {
  let scope: paper.PaperScope;
  let piece: paper.Layer;
  const alter = AlterEngine.alterState;
  const line = (segments: unknown[], more: object = {}) => new scope.Path({ segments, strokeColor: "black", strokeWidth: 2, parent: piece, ...more } as object);
  const across = (y: number, more: object = {}) => line([[0, y], [960, y]], more);

  const shown = () => scope.project.layers.find((l) => l.name === Engine.settings.activeLayerName)!;
  const paths = (l = shown()) => l.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && i.name !== "fabricBoundary" }) as paper.Path[];
  const outline = (l = shown()) => paths(l).filter((p) => p.closed).sort((a, b) => b.bounds.area - a.bounds.area)[0];
  const open = (l = shown()) => paths(l).filter((p) => !p.closed);
  const start = () => AlterEngine.startAlteration("cut_lines");
  const pick = (x: number, y: number) => AlterEngine.pickCutLine(P(x, y), 14);
  /** Whether any lines are found on a piece. */
  const hasLines = (l: paper.Layer) => {
    Engine.settings.activeLayerName = l.name;
    start();
    const has = AlterEngine.foundCutLines();
    AlterEngine.cancelAlteration();
    return has;
  };
  const box = (l = shown()) => ["left", "top", "right", "bottom"].map((side) => Math.round(outline(l).bounds[side as "left"]));

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    piece = new scope.Layer({ name: "Leg" });
    piece.activate();
    Engine.settings.activeLayerName = "Leg";
    line([[0, 0], [960, 0]]);
    line([[960, 0], [960, 1920]]);
    line([[[960, 1920], [0, 0], [-300, 60]], [[0, 1920], [300, 60], [0, 0]]]);
    line([[0, 1920], [0, 0]]);
    across(100);
    line([[[0, 1500], [0, 0], [300, 60]], [[960, 1500], [-300, 60], [0, 0]]]);
    across(1000);
    new scope.Path.Rectangle({ point: [300, 300], size: [200, 200], strokeColor: "black", strokeWidth: 2, name: "pocket", parent: piece });
    line([[480, 1700], [520, 1700]], { name: "mark" });
    line([[200, 1100], [200, 1800]], { name: "crease", strokeColor: "#ff0000" });
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("trims the piece to a line, with one closed outline whose curves stay curves", () => {
    start();
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(pick(480, 1545)).toBe(true);
    AlterEngine.commitAlteration();
    expect(alter.mode).toBe("none");
    expect(box()).toEqual([0, 0, 960, 1545]);
    expect(outline().hasHandles()).toBe(true);
    expect(outline().segments).toHaveLength(4);
    expect(outline().getNearestPoint(P(480, 1545)).getDistance(P(480, 1545))).toBeLessThan(0.5);
    expect(outline().strokeWidth).toBe(2);
    // The shorts line went, as it was another choice for the same edge. The waist line is still there to pick.
    expect(open().some((p) => Math.abs(p.bounds.top - 1000) < 1)).toBe(false);
    expect(open().some((p) => Math.abs(p.bounds.top - 100) < 1)).toBe(true);
    expect(hasLines(shown())).toBe(true);
  });

  it("takes away what's in the part cut off, and the end of a line that runs into it", () => {
    start();
    pick(480, 1545);
    AlterEngine.commitAlteration();
    expect(shown().children.some((c) => c.name === "mark")).toBe(false);
    expect(paths().some((p) => p.closed && Math.round(p.bounds.width) === 200)).toBe(true);
    const crease = open().find((p) => p.name?.startsWith("crease"))!;
    expect(crease.bounds.top).toBeCloseTo(1100, 0);
    expect(crease.bounds.bottom).toBeGreaterThan(1500);
    expect(crease.bounds.bottom).toBeLessThan(1546);
  });

  it("has one corner where a line stops just short of the outline", () => {
    line([[2, 1250], [957.5, 1250]]);
    start();
    pick(480, 1250);
    AlterEngine.commitAlteration();
    expect(outline().segments.map((s) => [Math.round(s.point.x), Math.round(s.point.y)]).sort()).toEqual([[0, 0], [0, 1250], [960, 0], [960, 1250]]);
  });

  it("takes the words cut off out of printed words that are one shape", () => {
    const letter = (x: number, y: number, size = 20) => new scope.Path.Rectangle({ point: [x, y], size: [size, size], insert: false });
    new scope.CompoundPath({ children: [letter(600, 1200), letter(600, 1750), letter(605, 1755, 5)], fillColor: "black", parent: piece });
    start();
    pick(480, 1545);
    AlterEngine.commitAlteration();
    const words = shown().getItems({ class: scope.CompoundPath }) as paper.CompoundPath[];
    expect(words.map((w) => w.children.map((c) => c.bounds.top))).toEqual([[1200]]);
  });

  it("takes a waist and a leg line together, but one leg line in place of another", () => {
    start();
    pick(480, 100);
    pick(480, 1000);
    pick(480, 1545);
    AlterEngine.commitAlteration();
    expect(box()).toEqual([0, 100, 960, 1545]);
  });

  it("lets go of a line picked again, or when the outline it cuts off is picked", () => {
    start();
    pick(480, 1000);
    pick(480, 1000);
    expect(AlterEngine.isAlterationReady()).toBe(false);
    pick(480, 1000);
    // The outline above the line isn't cut off.
    expect(pick(0, 400)).toBe(false);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(pick(0, 1700)).toBe(true);
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("cuts shorts off the way capris go, and swaps them together", () => {
    start();
    pick(480, 1000);
    AlterEngine.swapCutSide();
    // The capri line turned over too: it takes the shorts line's place, and keeps the hem.
    pick(480, 1545);
    AlterEngine.commitAlteration();
    const [left, top, right, bottom] = box();
    expect([left, top, right]).toEqual([0, 1500, 960]);
    expect(bottom).toBeGreaterThan(1920);
  });

  it("is as it was after swapping twice, with a waist line picked", () => {
    start();
    pick(480, 100);
    pick(480, 1000);
    AlterEngine.swapCutSide();
    AlterEngine.swapCutSide();
    AlterEngine.commitAlteration();
    expect(box().slice(1)).toEqual([expect.any(Number), 960, 1000]);
  });

  it("opens again with the same line and side, to pick another", () => {
    start();
    pick(480, 1000);
    AlterEngine.swapCutSide();
    AlterEngine.commitAlteration();
    expect(box()[1]).toBe(1000);
    AlterEngine.changeStep(shown(), 0);
    AlterEngine.commitAlteration();
    expect(box()[1]).toBe(1000);
    AlterEngine.changeStep(shown(), 0);
    AlterEngine.swapCutSide();
    pick(480, 1545);
    AlterEngine.commitAlteration();
    expect(box()).toEqual([0, 0, 960, 1545]);
  });

  it("does a later step again when the line changes", () => {
    start();
    pick(480, 1000);
    AlterEngine.commitAlteration();
    AlterEngine.startAlteration("slash_spread", "lengthen");
    alter.slashStart = P(-50, 400);
    alter.slashEnd = P(1010, 400);
    alter.spreadAmount = 1;
    AlterEngine.applySpread();
    AlterEngine.commitAlteration();
    expect(Math.round(outline().bounds.height)).toBe(1096);
    AlterEngine.changeStep(shown(), 0);
    pick(480, 1545);
    AlterEngine.commitAlteration();
    expect(AlterEngine.alterationSteps(shown()).map((s) => s.type)).toEqual(["cut_lines", "slash_spread"]);
    expect(Math.round(outline().bounds.height)).toBe(1641);
  });

  it("goes back to the whole piece with undo, and to the trimmed one with redo", () => {
    start();
    pick(480, 1000);
    AlterEngine.commitAlteration();
    Engine.undo();
    expect(open(scope.project.layers.find((l) => l.name === "Leg")!).length).toBeGreaterThan(5);
    expect(scope.project.layers.some((l) => AlterEngine.alterationSteps(l).length > 0)).toBe(false);
    Engine.redo();
    const altered = scope.project.layers.find((l) => AlterEngine.alterationSteps(l).length > 0)!;
    expect(Math.round(outline(altered).bounds.height)).toBe(1000);
  });

  it("can be changed in a pattern saved and opened again", async () => {
    start();
    pick(480, 1000);
    AlterEngine.commitAlteration();
    const svg = Engine.exportSVG();
    scope.project.clear();
    await importInitialSvg(svg, "Leg.svg", { onRasterLoad: () => {}, onOpened: () => {} });
    const opened = scope.project.layers.find((l) => AlterEngine.alterationSteps(l).length > 0)!;
    expect(outline(opened).bounds.height).toBeCloseTo(1000, 0);
    AlterEngine.changeStep(opened, 0);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    AlterEngine.commitAlteration();
    expect(outline().bounds.height).toBeCloseTo(1000, 0);
  });

  it("finds the lines on a piece in one size or several, and none on a plain one", () => {
    expect(hasLines(piece)).toBe(true);
    const plain = new scope.Layer({ name: "Plain" });
    new scope.Path.Rectangle({ point: [0, 0], size: [960, 1920], strokeColor: "black", parent: plain });
    expect(hasLines(plain)).toBe(false);
    const sized = new scope.Layer({ name: "Sized" });
    Engine.settings.patternLayers = ["10", "12"].map((name) => ({ id: name, name, visible: true }));
    for (const [i, id] of ["10", "12"].entries()) {
      const by = i * 20;
      new scope.Path.Rectangle({ point: [0, 0], size: [960 + by, 1920 + by], strokeColor: "black", parent: sized, data: { layer: id } });
      new scope.Path({ segments: [[0, 1500 + by], [960 + by, 1500 + by]], strokeColor: "black", parent: sized, data: { layer: id } });
    }
    expect(hasLines(sized)).toBe(true);
  });

  it("leaves out a labelled lengthen or shorten line, and the grainline", () => {
    for (const l of [...piece.children].filter((c) => [100, 1000].includes(Math.round(c.bounds.top)) || Math.round(c.bounds.top) === 1500)) l.remove();
    across(600);
    expect(hasLines(piece)).toBe(true);
    new scope.PointText({ point: [400, 590], content: "Lengthen or shorten here", parent: piece });
    expect(hasLines(piece)).toBe(false);
    Engine.setGrainlineAt(piece, P(480, 0), P(480, 1965));
    expect(hasLines(piece)).toBe(false);
  });

  describe("a line drawn by hand", () => {
    const points = () => alter.seamPoints;
    /** Draws a line from one place to another. */
    const drawFrom = (from: paper.Point, to: paper.Point) => {
      AlterEngine.drawCutLine();
      AlterEngine.moveSeamPoint(0, from);
      AlterEngine.moveSeamPoint(1, to);
    };
    const plain = (layers: string[] = []) => {
      const l = new scope.Layer({ name: "Plain" });
      Engine.settings.patternLayers = layers.map((name) => ({ id: name, name, visible: true }));
      (layers.length ? layers : [undefined]).forEach((id, i) =>
        new scope.Path.Rectangle({ point: [0, 0], size: [960 + i * 40, 1920 + i * 40], strokeColor: "black", parent: l, data: id ? { layer: id } : {} }),
      );
      Engine.settings.activeLayerName = "Plain";
      start();
      return l;
    };

    it("cuts a piece with no lines found on it, carried on to the edge from wherever it ends", () => {
      plain();
      expect(AlterEngine.foundCutLines()).toBe(false);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      drawFrom(P(200, 1500), P(700, 1500));
      expect(AlterEngine.isAlterationReady()).toBe(true);
      AlterEngine.commitAlteration();
      expect(box()).toEqual([0, 0, 960, 1500]);
      expect(outline().segments).toHaveLength(4);
    });

    it("keeps its curve, cuts off the other side when swapped, and is saved and opened again", () => {
      plain();
      drawFrom(P(-20, 1500), P(980, 1500));
      AlterEngine.bendSeamThrough(0, P(480, 1600));
      AlterEngine.commitAlteration();
      expect(outline().hasHandles()).toBe(true);
      expect(outline().getNearestPoint(P(480, 1600)).getDistance(P(480, 1600))).toBeLessThan(0.5);
      expect(box()[1]).toBe(0);
      AlterEngine.changeStep(shown(), 0);
      expect(points()).toHaveLength(2);
      expect(points()[0].handleOut.isZero()).toBe(false);
      AlterEngine.swapCutSide();
      AlterEngine.commitAlteration();
      expect(box()[3]).toBe(1920);
      expect(box()[1]).toBeGreaterThan(1490);
      AlterEngine.changeStep(shown(), 0);
      AlterEngine.commitAlteration();
      expect(box()[3]).toBe(1920);
    });

    it("cuts every size", () => {
      const sized = plain(["10", "12"]);
      drawFrom(P(-20, 1500), P(1100, 1500));
      expect(AlterEngine.sizesNotCut()).toEqual([]);
      AlterEngine.commitAlteration();
      expect(paths().filter((p) => p.closed).map((p) => Math.round(p.bounds.bottom))).toEqual([1500, 1500]);
      expect(sized.name).toBe("Plain");
    });

    it("goes with a line that was found, and takes the place of one that cuts the same part", () => {
      start();
      pick(480, 100);
      pick(480, 1000);
      drawFrom(P(-20, 1200), P(980, 1200));
      AlterEngine.commitAlteration();
      expect(box()).toEqual([0, 100, 960, 1200]);
    });

    it("doesn't lose a line that was found when it's only dragged over it", () => {
      start();
      pick(480, 100);
      drawFrom(P(-20, 50), P(980, 50));
      AlterEngine.moveSeamPoint(0, P(-20, 1200));
      AlterEngine.moveSeamPoint(1, P(980, 1200));
      AlterEngine.commitAlteration();
      expect(box()[1]).toBe(100);
    });

    it("loses a point, then itself, with Delete, and another that's drawn can be picked to shape", () => {
      plain();
      drawFrom(P(-20, 1500), P(980, 1500));
      drawFrom(P(-20, 200), P(980, 200));
      AlterEngine.addSeamPoint(P(480, 200));
      expect(points()).toHaveLength(3);
      AlterEngine.deleteFromCutLine();
      expect(points()).toHaveLength(2);
      expect(pick(480, 1500)).toBe(true);
      expect(points()[0].point.y).toBe(1500);
      AlterEngine.deleteFromCutLine();
      expect(AlterEngine.isShapingCutLine()).toBe(false);
      AlterEngine.commitAlteration();
      expect(box()).toEqual([0, 200, 960, 1920]);
    });

    it("starts across the middle of the piece, which stays the piece picked when the pattern's saved", () => {
      const l = plain();
      l.activate();
      AlterEngine.drawCutLine();
      expect(points().map((p) => p.point.x)).toEqual([144, 816]);
      Engine.snapshotProject();
      expect(Engine.getActiveLayer()?.name).toBe(alter.alteredLayerName);
    });

    it("isn't ready while it's beside the piece", () => {
      plain();
      drawFrom(P(1200, 300), P(1500, 300));
      expect(AlterEngine.isAlterationReady()).toBe(false);
    });

    it("turns and flips with its piece, still keeping the same side", () => {
      plain();
      drawFrom(P(-20, 1500), P(980, 1500));
      AlterEngine.bendSeamThrough(0, P(480, 1600));
      AlterEngine.commitAlteration();
      const area = Math.abs(outline().area);
      Engine.flipHorizontal();
      AlterEngine.changeStep(shown(), 0);
      AlterEngine.commitAlteration();
      expect(Math.abs(outline().area)).toBeCloseTo(area, -1);
    });
  });

  it("has Swap side once a line is picked", () => {
    const actions = { refresh: () => {}, refreshCanvas: () => {} } as unknown as EditActions;
    const swap = () => alterationUi("cut_lines").controls(actions).find((c) => c.classList.contains("edit-cut-lines-swap")) as HTMLButtonElement;
    start();
    expect(swap().disabled).toBe(true);
    pick(480, 1545);
    expect(swap().disabled).toBe(false);
    swap().click();
    AlterEngine.commitAlteration();
    expect(box()[1]).toBe(1500);
  });

  describe("matching another piece", () => {
    /** A piece beside the leg, as tall, with lines across it this far down. */
    const beside = (name: string, ys: number[], { height = 1920, width = 1100, x = 2000 } = {}) => {
      const layer = new scope.Layer({ name });
      const add = (from: number[], to: number[]) => line([from, to], { parent: layer });
      add([x, 0], [x + width, 0]);
      add([x + width, 0], [x + width, height]);
      add([x + width, height], [x, height]);
      add([x, height], [x, 0]);
      for (const y of ys) add([x, y], [x + width, y]);
      return layer;
    };
    /** Cuts the leg on the lines at these places, and gives the piece offered to match. */
    const cut = async (...places: [number, number][]) => {
      start();
      for (const [x, y] of places) pick(x, y);
      const made = AlterEngine.cutsMade();
      AlterEngine.commitAlteration();
      return { made, offered: await AlterEngine.pieceToMatch(shown(), made) };
    };
    const apply = () => AlterEngine.commitAlteration();

    it("offers the piece whose lines end at the same place, and picks them there", async () => {
      beside("Collar", [100], { height: 700 });
      beside("Back", [106, 700, 1008, 1500]);
      const { made, offered } = await cut([480, 100], [480, 1000]);
      expect(offered).toBe("Back");
      expect(AlterEngine.startCutLines("Back", made)).toBe(true);
      expect(AlterEngine.isMatchTied()).toBe(false);
      apply();
      expect(shown().name).toBe("Back (Altered)");
      expect(box()).toEqual([2000, 106, 3100, 1008]);
      // Undone on its own.
      expect(Engine.getLayoutPieces().map((l) => l.name).sort()).toEqual(["Back (Altered)", "Collar", "Leg (Altered)"]);
    });

    it("offers the nearest of the pieces that match as well", async () => {
      beside("Back D cup", [1000], { x: 9000 });
      beside("Back A cup", [1000]);
      beside("Back B cup", [1000], { x: 5000 });
      expect((await cut([480, 1000])).offered).toBe("Back A cup");
    });

    it("leaves lines that end at the same place as each other to be chosen between", async () => {
      const back = beside("Back", [998]);
      line([[2000, 1003], [2550, 1100], [3100, 1003]], { parent: back });
      const { made } = await cut([480, 1000]);
      AlterEngine.startCutLines("Back", made);
      expect(AlterEngine.isMatchTied()).toBe(true);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      pick(2550, 1100);
      expect(AlterEngine.isMatchTied()).toBe(false);
      apply();
      expect(box()).toEqual([2000, 0, 3100, 1100]);
    });

    it("picks one line of two when it's drawn twice", async () => {
      beside("Back", [1000, 1003]);
      const { made } = await cut([480, 1000]);
      AlterEngine.startCutLines("Back", made);
      expect(AlterEngine.isMatchTied()).toBe(false);
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("matches a front to its back past a bust dart in the side seam", async () => {
      const front = beside("Front", [1280], { height: 2200 });
      // The side seam steps out at the dart's point, and its legs stop just short of it.
      front.children.filter((c) => Math.abs(c.bounds.height - 2200) < 1 && c.bounds.left > 3000).forEach((c) => c.remove());
      line([[3100, 0], [3100, 500], [3130, 645], [3100, 780], [3100, 2200]], { parent: front });
      line([[3092, 500], [2500, 640]], { parent: front });
      line([[3094, 780], [2502, 643]], { parent: front });
      const { made, offered } = await cut([480, 1000]);
      expect(offered).toBe("Front");
      AlterEngine.startCutLines("Front", made);
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("offers the first piece's other matches before the next piece's", async () => {
      const actions = { refresh: () => {}, refreshCanvas: () => {} } as unknown as EditActions;
      const offered = async () => {
        document.querySelectorAll(".toast").forEach((x) => x.remove());
        alterationUi("cut_lines").apply!(actions);
        await vi.waitFor(() => expect(document.querySelector(".toast")).not.toBeNull());
        const toast = document.querySelector(".toast")!;
        toast.querySelector("button")!.click();
        return toast.textContent;
      };
      beside("Facing", [1000], { x: 1200, width: 400 });
      beside("Back", [1000], { x: 2000 });
      beside("Back facing", [1000], { x: 6000, width: 400 });
      start();
      pick(480, 1000);
      expect(await offered()).toContain("Facing has");
      // From the leg, not the facing.
      expect(await offered()).toContain("Back has");
      expect(await offered()).toContain("Back facing has");
    });

    it("stops looking when something else is started", async () => {
      beside("Back", [1000]);
      const { made } = await cut([480, 1000]);
      const looking = AlterEngine.pieceToMatch(shown(), made);
      start();
      pick(480, 100);
      expect(await looking).toBeNull();
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("goes by the sizes that agree, though a corner's missed on one", async () => {
      beside("Back", [1000]);
      const { made } = await cut([480, 1000]);
      const square = made.sizes[0].outline;
      // The largest size's seam measured longer than it is.
      const long = square.map(({ x, y }) => ({ x, y: y * 1.5 }));
      const sizes = [long, square, square].map((outline, i) => ({ id: i === 0 ? null : `${i}`, outline, strokes: [] }));
      const back = scope.project.layers.find((l) => l.name === "Back")!;
      expect(await AlterEngine.pieceToMatch(shown(), { sizes: sizes.slice(1, 2), cuts: made.cuts })).toBe("Back");
      expect(await AlterEngine.pieceToMatch(shown(), { sizes, cuts: [[made.cuts[0][0], made.cuts[0][0], made.cuts[0][0]]] })).toBe("Back");
      expect(back.visible).toBe(true);
    });

    it("keeps the same side as the other piece does", async () => {
      beside("Back", [1000]);
      start();
      pick(480, 1000);
      AlterEngine.swapCutSide();
      const made = AlterEngine.cutsMade();
      apply();
      AlterEngine.startCutLines("Back", made);
      apply();
      expect(box()).toEqual([2000, 1000, 3100, 1920]);
    });

    it("offers nothing where no line ends there, on another version of the piece, or on a piece that's cut already", async () => {
      beside("Back", [700, 1300]);
      expect((await cut([480, 1000])).offered).toBeNull();
      const back = beside("Side", [1000], { x: 4000 });
      AlterEngine.changeStep(shown(), 0);
      const again = AlterEngine.cutsMade();
      apply();
      const leg = shown();
      expect(await AlterEngine.pieceToMatch(leg, again)).toBe("Side");
      AlterEngine.startCutLines("Side", again);
      apply();
      expect(await AlterEngine.pieceToMatch(leg, again)).toBeNull();
      expect(back.visible).toBe(false);
      Engine.copyPiece(piece, "Leg 2");
      expect(await AlterEngine.pieceToMatch(leg, again)).toBeNull();
    });

    it("is offered in a message when the lines are applied, with a button that starts it", async () => {
      beside("Back", [1000]);
      document.querySelectorAll(".toast").forEach((x) => x.remove());
      const centreRect = vi.fn();
      const actions = { refresh: () => {}, refreshCanvas: () => {}, centreRect } as unknown as EditActions;
      start();
      pick(480, 1000);
      alterationUi("cut_lines").apply!(actions);
      await vi.waitFor(() => expect(document.querySelector(".toast")).not.toBeNull());
      const toast = [...document.querySelectorAll(".toast")].pop()!;
      expect(toast.textContent).toContain("Back has lines that end at the same place.");
      toast.querySelector("button")!.click();
      expect(alter.mode).toBe("cut_lines");
      expect(alter.originalLayerName).toBe("Back");
      // The back is moved to the middle of the screen.
      const [[rect]] = centreRect.mock.calls;
      expect([rect.center.x, rect.center.y].map(Math.round)).toEqual([2550, 960]);
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });
  });

  describe("the hint after splitting", () => {
    const label = (content: string, y: number, layer = piece) => new scope.PointText({ point: [300, y], content, fontSize: 14, fillColor: "black", parent: layer });
    const actions = { refresh: () => {}, refreshCanvas: () => {} };
    const toasts = () => [...document.querySelectorAll(".toast")];
    const hint = async (...pieces: paper.Layer[]) => {
      toasts().forEach((x) => x.remove());
      await hintCutLines(pieces, actions);
      return toasts()[0];
    };

    it("goes by a cut here label beside a line", () => {
      expect(AlterEngine.hasLabelledCutLine(piece)).toBe(false);
      label("Hip line", 990);
      label("Cut here for pants", 1900);
      expect(AlterEngine.hasLabelledCutLine(piece)).toBe(false);
      label("CUT HERE FOR SHORTS", 990);
      expect(AlterEngine.hasLabelledCutLine(piece)).toBe(true);
    });

    it.each(["SHORT-LENGTH CUT LINE", "Couper ici pour le short", "Cortar aquí"])("knows \"%s\"", (words) => {
      label(words, 990);
      expect(AlterEngine.hasLabelledCutLine(piece)).toBe(true);
    });

    it.each(["Cut on the fold", "Cut 2", "Cutting line"])("isn't for \"%s\"", (words) => {
      label(words, 990);
      expect(AlterEngine.hasLabelledCutLine(piece)).toBe(false);
    });

    it("names the piece, with a button that opens the tool on it", async () => {
      label("Cut here for shorts", 990);
      const plain = new scope.Layer({ name: "Pocket" });
      const said = await hint(plain, piece);
      expect(said.textContent).toContain("Leg has other cut lines.");
      said.querySelector("button")!.click();
      expect(alter.mode).toBe("cut_lines");
      expect(alter.originalLayerName).toBe("Leg");
    });

    it("counts the rest when there are more", async () => {
      label("Cut here for shorts", 990);
      const other = Engine.copyPiece(piece, "Back");
      expect((await hint(piece, other)).textContent).toContain("Leg and 1 more have other cut lines.");
    });

    it("says nothing without a label, or once the split's undone or something else is started", async () => {
      expect(await hint(piece)).toBeUndefined();
      label("Cut here for shorts", 990);
      const waiting = hint(piece);
      start();
      expect(await waiting).toBeUndefined();
      AlterEngine.cancelAlteration();
      const gone = Engine.copyPiece(piece, "Back");
      gone.remove();
      expect(await hint(gone)).toBeUndefined();
    });
  });

  describe("Keep as another piece", () => {
    const named = (name: string) => scope.project.layers.find((l) => l.name === name)!;
    const button = () =>
      alterationUi("cut_lines").controls({ refresh: () => {}, refreshCanvas: () => {} } as unknown as EditActions).find((c) => c.classList.contains("edit-cut-lines-keep")) as HTMLButtonElement;
    const listed = () => Engine.getLayoutPieces().map((l) => l.name).sort();
    const heights = () => ["Leg (Altered)", "Leg 2 (Altered)"].map((n) => Math.round(outline(named(n)).bounds.height));
    /** The leg cut off at the shorts line, and a second one at the capri line. */
    const makeBoth = () => {
      start();
      pick(480, 1000);
      expect(AlterEngine.keepAsAnotherPiece()).toEqual({ kept: "Leg (Altered)", next: "Leg 2" });
      expect(alter.mode).toBe("cut_lines");
      expect(AlterEngine.isAlterationReady()).toBe(false);
      pick(480 + 24, 1545 + 24);
      AlterEngine.commitAlteration();
    };

    it("applies the lines, and starts again on a copy of the whole piece", () => {
      makeBoth();
      expect(listed()).toEqual(["Leg (Altered)", "Leg 2 (Altered)"]);
      expect(heights()[0]).toBe(1000);
      expect(heights()[1]).toBeGreaterThan(1500);
    });

    it("does nothing until a line is picked", () => {
      start();
      expect(AlterEngine.keepAsAnotherPiece()).toBeNull();
      expect(alter.mode).toBe("cut_lines");
      expect(named("Leg 2")).toBeUndefined();
    });

    it("numbers a third version on from the second", () => {
      makeBoth();
      AlterEngine.changeStep(named("Leg 2 (Altered)"), 0);
      expect(AlterEngine.keepAsAnotherPiece()?.next).toBe("Leg 3");
    });

    it("copies the piece from before its other alterations, cut the way the piece is now", () => {
      start();
      pick(480, 1545);
      AlterEngine.commitAlteration();
      AlterEngine.startAlteration("slash_spread", "lengthen");
      alter.slashStart = P(-50, 400);
      alter.slashEnd = P(1010, 400);
      alter.spreadAmount = 1;
      AlterEngine.applySpread();
      AlterEngine.commitAlteration();
      Engine.setCutChoice(shown(), "fold");
      AlterEngine.changeStep(shown(), 0);
      AlterEngine.keepAsAnotherPiece();
      AlterEngine.cancelAlteration();
      const copy = named("Leg 2");
      expect(AlterEngine.alterationSteps(copy)).toEqual([]);
      expect(copy.children.filter((c) => !c.data?.isHelper)).toHaveLength(piece.children.length);
      expect(Engine.getCutting(copy)).toEqual(Engine.getCutting(named("Leg (Altered)")));
      expect(Engine.getCutting(copy)).not.toBe(Engine.getCutting(named("Leg (Altered)")));
      expect(AlterEngine.alterationSteps(named("Leg (Altered)")).map((s) => s.type)).toEqual(["cut_lines", "slash_spread"]);
    });

    it("has its grainline confirmed if the piece does, so opening it isn't a step to undo", () => {
      Engine.setGrainlineAt(piece, P(480, 200), P(480, 900));
      const grain = (l: paper.Layer) => l.getItem({ match: (i: paper.Item) => !!i.data?.isGrainline });
      grain(piece).data = { ...grain(piece).data, grainlineConfirmed: false };
      start();
      pick(480, 1000);
      AlterEngine.commitAlteration();
      Engine.confirmPiece(shown());
      AlterEngine.changeStep(shown(), 0);
      button().click();
      AlterEngine.cancelAlteration();
      expect(grain(named("Leg 2")).data.grainlineConfirmed).toBe(true);
      Engine.confirmPiece(named("Leg 2"));
      Engine.saveSettings();
      expect(Engine.commitHistory()).toBe(false);
    });

    it("shows the layers the piece shows", () => {
      Engine.settings.patternLayers = [{ id: "notes", name: "Notes", visible: true }];
      Engine.settings.pieceLayers = { Leg: { notes: false } };
      start();
      pick(480, 1000);
      AlterEngine.keepAsAnotherPiece();
      AlterEngine.cancelAlteration();
      expect(Engine.settings.pieceLayers["Leg 2"]).toEqual({ notes: false });
    });

    it("undoes the second version, then the copy, then the first", () => {
      start();
      pick(480, 1000);
      button().click();
      pick(504, 1569);
      AlterEngine.commitAlteration();
      Engine.undo();
      expect(listed()).toEqual(["Leg (Altered)", "Leg 2"]);
      Engine.undo();
      expect(listed()).toEqual(["Leg (Altered)"]);
      Engine.undo();
      expect(listed()).toEqual(["Leg"]);
      for (let i = 0; i < 3; i++) Engine.redo();
      expect(Engine.getHistoryList().slice(-2).map((h) => h.label)).toEqual(["Added a piece", "Choose cut lines"]);
      expect(listed()).toEqual(["Leg (Altered)", "Leg 2 (Altered)"]);
    });

    it("leaves one version when the other is deleted", () => {
      makeBoth();
      deletePieceLayer(named("Leg (Altered)"));
      expect(listed()).toEqual(["Leg 2 (Altered)"]);
      expect(named("Leg 2")).toBeDefined();
      AlterEngine.changeStep(named("Leg 2 (Altered)"), 0);
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("keeps both in a pattern saved and opened again, each with its own lines", async () => {
      makeBoth();
      const before = heights();
      const svg = Engine.exportSVG();
      scope.project.clear();
      await importInitialSvg(svg, "Leg.svg", { onRasterLoad: () => {}, onOpened: () => {} });
      expect(listed()).toEqual(["Leg (Altered)", "Leg 2 (Altered)"]);
      for (const name of listed()) {
        AlterEngine.changeStep(named(name), 0);
        AlterEngine.commitAlteration();
      }
      expect(heights()).toEqual(before);
    });

    it("is in the toolbar, and works once a line is picked", () => {
      start();
      expect(button().disabled).toBe(true);
      pick(480, 1000);
      button().click();
      expect(alter.originalLayerName).toBe("Leg 2");
      expect(document.body.textContent).toContain("Leg (Altered) is kept. Now choose the lines for Leg 2, or press Apply to keep it whole.");
    });

    it("keeps the second version whole when it's applied with no line picked", () => {
      const actions = { refresh: () => {}, refreshCanvas: () => {} } as unknown as EditActions;
      const says = () => alterationUi("cut_lines").controls(actions).map((c) => c.textContent).join(" ");
      start();
      expect(says()).not.toContain("keep it whole");
      pick(480, 1000);
      button().click();
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(says()).toContain("or press Apply to keep it whole");
      // A line picked and let go of again.
      pick(504, 1024);
      expect(says()).not.toContain("keep it whole");
      pick(504, 1024);
      alterationUi("cut_lines").apply!(actions);
      expect(alter.mode).toBe("none");
      expect(listed()).toEqual(["Leg (Altered)", "Leg 2"]);
      expect(AlterEngine.alterationSteps(named("Leg 2"))).toEqual([]);
      expect(named("Leg 2").visible).toBe(true);
      expect(named("Leg 2").children.filter((c) => !c.data?.isHelper)).toHaveLength(piece.children.length);
      expect(Math.round(outline(named("Leg (Altered)")).bounds.height)).toBe(1000);
    });

    it("needs a line again once a cut version is opened to change", () => {
      makeBoth();
      AlterEngine.changeStep(named("Leg 2 (Altered)"), 0);
      pick(504, 1569);
      expect(AlterEngine.hasCutLinePicked()).toBe(false);
      expect(AlterEngine.isAlterationReady()).toBe(false);
    });
  });

  /**
   * Pants in three sizes, each 20 wider and 40 longer than the one before, with a waist line and a
   * capri line, and shorts lines at `shorts` of the way down.
   */
  describe("on several sizes", () => {
    const SIZES = ["10", "12", "14"];
    const LOOKS = [[], [20, 10], [4, 8]];
    let pants: paper.Layer;

    const wide = (i: number) => 960 + 20 * i;
    const long = (i: number) => 1920 + 40 * i;
    const draw = (i: number, by: "layer" | "style", segments: number[][], more: object = {}) =>
      new scope.Path({ segments, strokeColor: "black", strokeWidth: 2, parent: pants, ...(by === "layer" ? { data: { layer: SIZES[i] } } : { dashArray: LOOKS[i] }), ...more });

    /** `without` are the sizes with no shorts line. */
    const makePants = ({ by = "layer", shorts = [0.5, 0.5, 0.5], without = [] }: { by?: "layer" | "style"; shorts?: number[]; without?: number[] } = {}) => {
      piece.remove();
      pants = new scope.Layer({ name: "Pants" });
      if (by === "layer") Engine.settings.patternLayers = SIZES.map((name) => ({ id: name, name, visible: true }));
      SIZES.forEach((_, i) => {
        draw(i, by, [[0, 0], [wide(i), 0], [wide(i), long(i)], [0, long(i)]], { closed: true });
        draw(i, by, [[0, long(i) * 0.75], [wide(i), long(i) * 0.75]]);
        if (!without.includes(i)) draw(i, by, [[0, long(i) * shorts[i]], [wide(i), long(i) * shorts[i]]]);
      });
      Engine.settings.activeLayerName = "Pants";
    };
    const outlines = (l = shown()) => paths(l).filter((p) => p.closed).sort((a, b) => a.bounds.width - b.bounds.width);
    const spans = (l = shown()) => outlines(l).map((p) => [Math.round(p.bounds.top), Math.round(p.bounds.bottom)]);

    it.each(["layer", "style"] as const)("trims every size with one tap, its sizes told apart by %s", (by) => {
      makePants({ by });
      start();
      expect(pick(400, 1470)).toBe(true);
      expect(AlterEngine.sizesNotCut()).toEqual([]);
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[0, 1440], [0, 1470], [0, 1500]]);
      expect(outlines().map((p) => (by === "layer" ? p.data.layer : p.dashArray))).toEqual(by === "layer" ? SIZES : LOOKS);
      // The other lines for the same edge went, on every size.
      expect(open()).toEqual([]);
      expect(Engine.sizeOutlinesOf(shown())[0].outlines).toHaveLength(3);
    });

    it("swaps the side on every size, past the middle on some and not on others", () => {
      makePants({ shorts: [0.46, 0.5, 0.54] });
      start();
      pick(400, 0.5 * long(1));
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[0, 883], [0, 980], [0, 1080]]);
      AlterEngine.changeStep(shown(), 0);
      AlterEngine.swapCutSide();
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[883, 1920], [980, 1960], [1080, 2000]]);
      AlterEngine.changeStep(shown(), 0);
      expect(AlterEngine.sizesNotCut()).toEqual([]);
      AlterEngine.swapCutSide();
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[0, 883], [0, 980], [0, 1080]]);
    });

    it("trims every size to a line drawn once for all of them, and takes it away", () => {
      makePants({ without: [0, 1, 2] });
      new scope.Path({ segments: [[0, 1100], [1000, 1100]], strokeColor: "red", strokeWidth: 1, parent: pants });
      new scope.Path({ segments: [[300, 100], [300, 1800]], strokeColor: "blue", strokeWidth: 1, parent: pants });
      start();
      pick(400, 1100);
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[0, 1100], [0, 1100], [0, 1100]]);
      // What's left is the part of the shared line down the piece that's above it, whole.
      expect(open().map((p) => [Math.round(p.bounds.top), Math.round(p.bounds.bottom)])).toEqual([[100, 1100]]);
    });

    it("leaves what sizes share to the largest size that has it", () => {
      makePants();
      new scope.Path({ segments: [[300, 100], [300, 1800]], strokeColor: "blue", strokeWidth: 1, parent: pants });
      start();
      pick(400, 1440);
      AlterEngine.commitAlteration();
      expect(open().map((p) => [Math.round(p.bounds.top), Math.round(p.bounds.bottom)])).toEqual([[100, 1500]]);
    });

    it("leaves a size whole when its line isn't found, and says which", () => {
      makePants({ without: [1] });
      start();
      pick(400, 0.5 * long(2));
      expect(AlterEngine.sizesNotCut()).toEqual(["12"]);
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[0, 960], [0, 1960], [0, 1000]]);
      // Its own capri line is still there to pick.
      expect(open().map((p) => p.data.layer)).toEqual(["12"]);
    });

    it("takes the line picked by hand for a size it wasn't found on, and keeps it", () => {
      makePants({ without: [1] });
      // Too far from the others' to be taken for the same line.
      draw(1, "layer", [[0, 500], [wide(1), 500]]);
      start();
      pick(400, 0.5 * long(2));
      expect(AlterEngine.sizesNotCut()).toEqual(["12"]);
      pick(400, 500);
      expect(AlterEngine.sizesNotCut()).toEqual([]);
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[0, 960], [0, 500], [0, 1000]]);
      AlterEngine.changeStep(shown(), 0);
      expect(AlterEngine.sizesNotCut()).toEqual([]);
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[0, 960], [0, 500], [0, 1000]]);
    });

    it("trims a hidden size too, which stays hidden and can't be tapped", () => {
      makePants();
      Engine.setPatternLayersVisible(["14"], false);
      start();
      expect(pick(400, 1500)).toBe(false);
      expect(pick(400, 1470)).toBe(true);
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[0, 1440], [0, 1470], [0, 1500]]);
      expect(outlines().map((p) => p.visible)).toEqual([true, true, false]);
    });

    it("keeps a side the sizes share while one of them isn't trimmed", () => {
      makePants();
      pants.removeChildren();
      SIZES.forEach((_, i) => {
        draw(i, "layer", [[0, 0], [wide(i), 0], [wide(i), long(i)], [0, long(i)]]);
        if (i !== 1) draw(i, "layer", [[0, 0.55 * long(i)], [wide(i), 0.55 * long(i)]]);
      });
      new scope.Path({ segments: [[0, 0], [0, 2000]], strokeColor: "blue", strokeWidth: 1, name: "side", parent: pants });
      start();
      pick(400, 1056);
      expect(AlterEngine.sizesNotCut()).toEqual(["12"]);
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[0, 1056], [0, 1100]]);
      expect(shown().getItems({ match: (i: paper.Item) => !!i.name?.startsWith("side") })).toHaveLength(1);
      expect(Engine.sizeOutlinesOf(shown()).flatMap((p) => p.outlines)).toHaveLength(3);
    });

    it("can be graded between sizes after, and that goes in after it, before a dart", () => {
      makePants();
      start();
      pick(400, 1470);
      AlterEngine.commitAlteration();
      const trimmed = Engine.blendablePieceOf(shown())!;
      expect(trimmed.sizes.map((s) => s.name)).toEqual(SIZES);
      expect(trimmed.outlines.map((o) => Math.round(o.loop.bbox.maxY)).sort()).toEqual([1440, 1470, 1500]);
      AlterEngine.startAlteration("blend_sizes");
      expect(AlterEngine.isAlterationReady()).toBe(true);
      AlterEngine.commitAlteration();
      expect(AlterEngine.alterationSteps(shown()).map((s) => s.type)).toEqual(["cut_lines", "blend_sizes"]);
      // Another line picked, and the grading done again on it.
      AlterEngine.changeStep(shown(), 0);
      pick(400, 0.5 * long(1));
      AlterEngine.commitAlteration();
      expect(AlterEngine.alterationSteps(shown()).map((s) => s.type)).toEqual(["cut_lines", "blend_sizes"]);
      expect(outline().bounds.bottom).toBeLessThan(1010);
    });

    it("trims a new size graded before it, with its lines", () => {
      makePants();
      Engine.addGradedSize(Engine.newSizeChoices()[1]);
      start();
      pick(400, 1470);
      expect(AlterEngine.sizesNotCut()).toEqual([]);
      AlterEngine.commitAlteration();
      expect(spans()).toEqual([[0, 1440], [0, 1470], [0, 1500], [0, 1530]]);
      expect(outlines()[3].bounds.width).toBeCloseTo(wide(3));
    });

    it("names the sizes in the toolbar", () => {
      makePants({ without: [1] });
      const actions = { refresh: () => {}, refreshCanvas: () => {} } as unknown as EditActions;
      const text = () => alterationUi("cut_lines").controls(actions).map((c) => c.textContent).join(" ");
      start();
      pick(400, 0.5 * long(2));
      expect(text()).toContain("Not found on 12");
      pick(400, 0.5 * long(2));
      expect(text()).not.toContain("Not found");
    });
  });
});
