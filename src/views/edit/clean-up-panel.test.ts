import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { state } from "@/state";
import { handleCleanUpTap, isCleaningUp, leaveCleaningUp, renderCleanUpPreview, startCleaningUp } from "./clean-up-panel";
import { renderEditDrawer } from "./drawer";
import { setOpenCuttingPiece } from "./cutting";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/dom", async (original) => ({ ...(await original<typeof import("@/lib/dom")>()), showToast: toast }));

describe("Clean up in the Pieces tab", () => {
  let scope: paper.PaperScope;
  const actions = { refresh: vi.fn(), refreshCanvas: vi.fn(() => renderCleanUpPreview()), showRect: vi.fn() };
  const line = (d: string, layer?: string) => {
    const path = new scope.Path(d);
    path.set({ strokeColor: new scope.Color(0, 0, 0), strokeWidth: 1 });
    path.data = layer ? { layer } : {};
    return path;
  };
  const drawer = () => renderEditDrawer(actions);
  const press = (selector: string) => drawer().querySelector<HTMLElement>(selector)!.click();
  /** The rows of pieces, and of those found in a pattern that isn't split. */
  const rows = () => [...drawer().querySelectorAll<HTMLElement>(".edit-pieces .menu-item")];
  const nameOf = (row: HTMLElement) => (row.querySelector(".edit-piece-name") ?? row).textContent!;
  const pressRow = (name: string) => rows().find((r) => nameOf(r) === name)!.click();
  const openRows = () => rows().filter((r) => r.getAttribute("aria-expanded") === "true").map(nameOf);
  const redRows = () => rows().filter((r) => r.querySelector(".is-red")).map(nameOf);
  const sizes = () => [...drawer().querySelectorAll<HTMLButtonElement>(".edit-clean-up-sizes button")].map((b) => (b.disabled ? `(${b.textContent})` : b.textContent));
  /** The pattern, without what the app draws over it. */
  const pattern = () => scope.project.layers.filter((l) => !l.data?.isHelper).map((l) => l.children.filter((c) => !c.data?.isHelper).map((c) => c.exportJSON()));
  const labels = () => Engine.getHistoryList().map((h) => h.label);
  const preview = () => scope.project.layers.find((l) => l.data?.isCleanUpPreview);
  const lines = (name: string) =>
    scope.project.layers.find((l) => l.name === name)!.getItems({ match: (i: paper.Item) => i.className === "Path" && !Engine.isSetAside(i) }) as paper.Path[];

  /** A piece in two sizes, each in two lines. Its sizes' tops are `gap` short of the side. */
  const piece = (name: string, x: number, gap = 0) => {
    const layer = new scope.Layer({ name });
    for (const [i, size] of ["a", "b"].entries()) {
      const [l, r, t, b] = [x - 10 * i, x + 400 + 10 * i, 100 - 10 * i, 700 + 10 * i];
      line(`M${r - gap} ${t}H${l}V${b}`, size);
      line(`M${l} ${b}H${r}V${t}`, size);
    }
    return layer;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 1000));
    Engine.setPaperScope(scope);
    Engine.settings.patternLayers = [{ id: "a", name: "8", visible: true }, { id: "b", name: "10", visible: true }];
    piece("Front", 100);
    piece("Back", 700, 50);
    Engine.settings.activeLayerName = "Front";
    // The history keeps the pattern as it's saved, which takes a name.
    state.currentFileName = "test.svg";
    Engine.snapshotProject();
    Engine.resetHistory("Opened");
  });
  afterEach(() => {
    leaveCleaningUp();
    scope.project.clear();
    state.currentFileName = "";
  });

  it("shows the new outlines over the pattern without changing it, with Cancel and Apply in place of the tab's buttons", () => {
    const before = pattern();
    expect(drawer().querySelector(".edit-clean-up-apply")).toBeNull();
    startCleaningUp(actions);
    const buttons = () => [...drawer().querySelectorAll(".edit-drawer-actions button, .edit-clean-up-cancel, .edit-clean-up-apply")].map((b) => b.textContent!.trim() || b.getAttribute("title"));
    expect(buttons()).toEqual(["Cancel", "Apply"]);
    expect(rows().map(nameOf)).toEqual(["Back", "Front"]);
    expect(redRows()).toEqual(["Back"]);
    expect(preview()!.children.filter((c) => c.className === "Path" && (c as paper.Path).closed && !!c.strokeColor && (c as paper.Path).segments.length >= 4 && c.bounds.width > 300)).toHaveLength(4);
    // On a layer of its own that isn't a piece.
    expect(Engine.getPatternLayers().map((l) => l.name)).toEqual(["Front", "Back"]);

    press(".edit-clean-up-cancel");
    expect(isCleaningUp()).toBe(false);
    expect(preview()).toBeUndefined();
    expect(pattern()).toEqual(before);
    expect(Engine.settings.patternLayers).toHaveLength(2);
    expect(buttons()).not.toContain("Cancel");
  });

  it("opens a piece to its sizes and nothing else, one at a time, and brings it into view", () => {
    setOpenCuttingPiece("Front");
    startCleaningUp(actions);
    expect([openRows(), sizes(), drawer().querySelector(".edit-cutting")]).toEqual([[], [], null]);
    pressRow("Front");
    expect([openRows(), sizes()]).toEqual([["Front"], ["8", "10"]]);
    expect(actions.showRect).toHaveBeenCalledTimes(1);
    pressRow("Back");
    expect(openRows()).toEqual(["Back"]);
    pressRow("Back");
    expect([openRows(), sizes()]).toEqual([[], []]);
    expect(Engine.isPiecePicked()).toBe(false);
    setOpenCuttingPiece(null);
  });

  it("opens the piece tapped on the pattern, away from its lines, and closes it with a tap on none", () => {
    startCleaningUp(actions);
    handleCleanUpTap(new scope.Point(900, 400), 10);
    expect(openRows()).toEqual(["Back"]);
    handleCleanUpTap(new scope.Point(5, 5), 10);
    expect(openRows()).toEqual([]);
  });

  it("applies every piece and size, and Undo and Redo go through each step", () => {
    const before = pattern();
    startCleaningUp(actions);
    press(".edit-clean-up-apply");
    expect(isCleaningUp()).toBe(false);
    for (const name of ["Front", "Back"]) expect(lines(name).map((l) => l.closed)).toEqual([false, false, false, false, true, true].slice(-lines(name).length));
    expect(toast.mock.calls.at(-1)![0]).toBe("Cleaned up 2 pieces.");
    expect(labels()).toEqual(["Opened", "Started cleaning up", "Cleaned up outlines"]);
    Engine.undo();
    expect(isCleaningUp()).toBe(true);
    Engine.undo();
    expect(isCleaningUp()).toBe(false);
    expect(pattern()).toEqual(before);
    Engine.redo();
    expect(isCleaningUp()).toBe(true);
    press(".edit-clean-up-cancel");
    expect(pattern()).toEqual(before);
    Engine.undo();
    expect(isCleaningUp()).toBe(true);
  });

  it("leaves an altered piece alone: its row doesn't open", () => {
    scope.project.layers.find((l) => l.name === "Back")!.data = { isAlteredLayer: true };
    startCleaningUp(actions);
    expect(rows().map(nameOf)).toEqual(["Back", "Front"]);
    pressRow("Back");
    expect([openRows(), redRows()]).toEqual([[], []]);
  });

  it("doesn't draw a piece or size that's hidden", () => {
    startCleaningUp(actions);
    const drawn = () => {
      renderCleanUpPreview();
      return preview()!.children.filter((c) => c.className === "Path" && (c as paper.Path).closed && !!c.strokeColor && c.bounds.width > 300).length;
    };
    expect(drawn()).toBe(4);
    Engine.setLayerVisible(scope.project.layers.find((l) => l.name === "Front")!, false);
    expect(drawn()).toBe(2);
    Engine.setPatternLayersVisible(["a"], false);
    expect(drawn()).toBe(1);
  });

  it("lists the pieces found under the one row of a pattern that isn't split", () => {
    const [front, back] = Engine.getPatternLayers();
    front.addChildren(back.removeChildren());
    back.remove();
    front.name = "Pattern";
    startCleaningUp(actions);
    expect(rows().map(nameOf)).toEqual(["Pattern", "Piece 1", "Piece 2"]);
    pressRow("Pattern");
    expect(openRows()).toEqual([]);
    pressRow("Piece 2");
    expect([openRows(), sizes()]).toEqual([["Piece 2"], ["8", "10"]]);
  });

  it("lists sizes drawn in the same line style as one piece, numbered", () => {
    scope.project.layers.find((l) => l.name === "Front")!.children.forEach((l) => (l.data = { layer: "a" }));
    startCleaningUp(actions);
    expect(rows().map(nameOf)).toEqual(["Back", "Front"]);
    pressRow("Front");
    expect(sizes()).toEqual(["8 1", "8 2"]);
  });

  it("greys out a size that couldn't be closed, and leaves its lines", () => {
    const front = scope.project.layers.find((l) => l.name === "Front")!;
    front.removeChildren();
    front.activate();
    line("M200 700H100V100H500V700H400", "a");
    line("M510 90H90V710H510V90", "b");
    startCleaningUp(actions);
    pressRow("Front");
    expect(sizes()).toEqual(["(8)", "10"]);
    press(".edit-clean-up-apply");
    expect(lines("Front").map((l) => [l.data.layer, l.closed])).toEqual([["a", false], ["b", true]]);
  });

  it("says so when no outline closes, and is over", () => {
    scope.project.layers.forEach((l) => l.removeChildren());
    scope.project.layers.find((l) => l.name === "Front")!.activate();
    line("M100 100H500", "a");
    startCleaningUp(actions);
    expect(toast.mock.calls.at(-1)![0]).toContain("Couldn't find an outline that closes");
    expect(isCleaningUp()).toBe(false);
  });

  it("says so when the outlines are clean already, and is over", () => {
    startCleaningUp(actions);
    press(".edit-clean-up-apply");
    startCleaningUp(actions);
    expect(toast.mock.calls.at(-1)![0]).toContain("no outlines to clean up");
    expect(isCleaningUp()).toBe(false);
  });
});
