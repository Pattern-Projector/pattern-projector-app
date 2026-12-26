import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { canRedoCleanUp, cancelCleaningUp, handleCleanUpTap, isCleaningUp, redoCleanUp, renderCleanUpPreview, renderCleanUpTab, startCleaningUp, undoCleanUp } from "./clean-up-panel";

describe("Clean up outlines in the Layers tab", () => {
  let scope: paper.PaperScope;
  const actions = { refresh: vi.fn(), refreshCanvas: vi.fn(() => renderCleanUpPreview()), showRect: vi.fn() };
  const line = (d: string, layer?: string) => {
    const path = new scope.Path(d);
    path.set({ strokeColor: new scope.Color(0, 0, 0), strokeWidth: 1 });
    path.data = layer ? { layer } : {};
    return path;
  };
  const tab = () => renderCleanUpTab(actions);
  const body = () => {
    const div = document.createElement("div");
    div.append(...tab().body);
    return div;
  };
  const rows = () => Array.from(body().querySelectorAll<HTMLElement>(".edit-clean-up-row"));
  const names = () => rows().map((r) => r.querySelector(".edit-clean-up-piece > span")!.textContent);
  const ticked = (row: number) => rows()[row].querySelector<HTMLInputElement>(".edit-clean-up-tick input")!.checked;
  const press = (el: Element | null) => (el as HTMLElement).click();
  const preview = () => scope.project.layers.find((l) => l.data?.isCleanUpPreview);
  const lines = (name: string) =>
    scope.project.layers.find((l) => l.name === name)!.getItems({ match: (i: paper.Item) => i.className === "Path" && !Engine.isOriginalLine(i) }) as paper.Path[];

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
    Engine.snapshotProject();
    Engine.resetHistory("Opened");
  });
  afterEach(() => {
    cancelCleaningUp();
    scope.project.clear();
  });

  it("shows the new outlines over the pattern without changing it, and lists the piece with a wide gap first", () => {
    const before = scope.project.layers.map((l) => l.exportJSON());
    startCleaningUp(actions);
    expect(names()).toEqual(["Back", "Front"]);
    expect(rows()[0].textContent).toContain("Filled a gap of 1/2 in");
    expect(rows()[1].querySelector(".edit-clean-up-reason")).toBeNull();
    expect(preview()!.children.filter((c) => c.className === "Path" && (c as paper.Path).closed && !!c.strokeColor && (c as paper.Path).segments.length >= 4 && c.bounds.width > 300)).toHaveLength(4);
    // On a layer of its own that isn't a piece.
    expect(Engine.getPatternLayers().map((l) => l.name)).toEqual(["Front", "Back"]);

    press(tab().actions[0]);
    expect(isCleaningUp()).toBe(false);
    expect(preview()).toBeUndefined();
    expect(scope.project.layers.map((l) => l.exportJSON())).toEqual(before);
    expect(Engine.settings.patternLayers).toHaveLength(2);
  });

  it("cleans up only the pieces and sizes ticked, in one step", () => {
    startCleaningUp(actions);
    press(rows()[0].querySelector(".edit-clean-up-tick input"));
    expect(ticked(0)).toBe(false);
    press(body().querySelectorAll(".edit-clean-up-sizes button")[1]);
    press(tab().actions[1]);
    expect(isCleaningUp()).toBe(false);
    expect(lines("Front").map((l) => l.closed).sort()).toEqual([false, false, true]);
    expect(lines("Back").every((l) => !l.closed)).toBe(true);

    Engine.snapshotProject();
    Engine.commitHistory();
    expect(Engine.getHistoryList().map((h) => h.label)).toEqual(["Opened", "Cleaned up outlines"]);
    Engine.undo();
    expect(lines("Front").some((l) => l.closed)).toBe(false);
    expect(Engine.settings.patternLayers).toHaveLength(2);
  });

  it("can't be applied with nothing ticked", () => {
    startCleaningUp(actions);
    const applyButton = () => tab().actions[1] as HTMLButtonElement;
    expect(applyButton().disabled).toBe(false);
    for (let i = 0; i < 2; i++) press(rows()[i].querySelector(".edit-clean-up-tick input"));
    expect(applyButton().disabled).toBe(true);
  });

  it("brings a piece into view from its name, without unticking it, and a tap on the pattern picks it in the list", () => {
    startCleaningUp(actions);
    press(rows()[1].querySelector(".edit-clean-up-piece"));
    expect(actions.showRect).toHaveBeenCalledTimes(1);
    expect(rows()[1].className).toContain("active");
    expect(ticked(1)).toBe(true);
    handleCleanUpTap(new scope.Point(900, 400), 10);
    expect(rows().map((r) => r.className.includes("active"))).toEqual([true, false]);
    handleCleanUpTap(new scope.Point(5, 5), 10);
    expect(rows().some((r) => r.className.includes("active"))).toBe(false);
  });

  it("lists an altered piece last, with nothing to tick", () => {
    scope.project.layers.find((l) => l.name === "Back")!.data = { isAlteredLayer: true };
    startCleaningUp(actions);
    expect(names()).toEqual(["Front", "Back"]);
    expect(rows()[1].textContent).toContain("already altered");
    expect(rows()[1].querySelector<HTMLButtonElement>(".edit-clean-up-tick input")!.disabled).toBe(true);
  });

  it("undoes ticks one at a time, then closes, and leaves the steps before it alone", () => {
    lines("Back")[0].position.x += 1;
    Engine.pushHistory("Moved");
    startCleaningUp(actions);
    const sizeOn = () => body().querySelectorAll(".edit-clean-up-sizes button")[1].getAttribute("aria-pressed");
    press(rows()[0].querySelector(".edit-clean-up-tick input"));
    press(body().querySelectorAll(".edit-clean-up-sizes button")[1]);
    expect([ticked(0), sizeOn()]).toEqual([false, "false"]);
    undoCleanUp();
    expect([ticked(0), sizeOn()]).toEqual([false, "true"]);
    undoCleanUp();
    expect([ticked(0), sizeOn()]).toEqual([true, "true"]);
    redoCleanUp();
    expect([ticked(0), sizeOn(), canRedoCleanUp()]).toEqual([false, "true", true]);
    undoCleanUp();
    expect(undoCleanUp()).toBe(true);
    expect(isCleaningUp()).toBe(false);
    expect(Engine.getHistoryList().find((h) => h.isCurrent)!.label).toBe("Moved");
    expect(undoCleanUp()).toBe(false);
  });

  it("looks again when the pattern has changed since", () => {
    startCleaningUp(actions);
    lines("Back").forEach((l) => l.remove());
    Engine.pushHistory("Deleted");
    Engine.snapshotProject();
    Engine.commitHistory();
    expect(names()).toEqual(["Front"]);
  });

  it("numbers the pieces of a pattern that isn't split yet", () => {
    const [front, back] = Engine.getPatternLayers();
    front.addChildren(back.removeChildren());
    back.remove();
    startCleaningUp(actions);
    expect(names().sort()).toEqual(["Piece 1", "Piece 2"]);
  });

  it("lists sizes drawn in the same line style as one piece", () => {
    const front = scope.project.layers.find((l) => l.name === "Front")!;
    front.children.forEach((l) => (l.data = { layer: "a" }));
    startCleaningUp(actions);
    expect(names().sort()).toEqual(["Back", "Front"]);
    expect(body().textContent).not.toContain("Couldn't close");
    press(rows().find((r) => r.textContent!.includes("Front"))!.querySelector(".edit-clean-up-tick input"));
    press(tab().actions[1]);
    expect(lines("Front").every((l) => !l.closed)).toBe(true);
    expect(lines("Back").filter((l) => l.closed)).toHaveLength(2);
  });

  describe("fixed by hand", () => {
    const tapAt = (x: number, y: number) => handleCleanUpTap(new scope.Point(x, y), 10);
    const rowOf = (name: string) => rows().find((r) => r.textContent!.includes(name))!;
    const rings = () => preview()!.children.filter((c) => c.className === "Path" && (c as paper.Path).segments.length === 4 && c.bounds.width < 20);
    /** Undo or Redo, drawn again after as the app does. */
    const step = (go: () => boolean) => {
      const went = go();
      if (went) renderCleanUpPreview();
      return went;
    };
    const newLine = (name: string, layer: string) => lines(name).find((l) => l.closed && l.data.layer === layer);
    const front = () => scope.project.layers.find((l) => l.name === "Front")!;
    const redraw = (paths: [string, string][]) => {
      front().removeChildren();
      front().activate();
      for (const [d, layer] of paths) line(d, layer);
    };
    /** Front in size 10 as before, and size 8 with a gap `wide` across its hem. */
    const withGap = (wide: number) => redraw([[`M${300 - wide / 2} 700H100V100H500V700H${300 + wide / 2}`, "a"], ["M510 90H90V710H510V90", "b"]]);

    it("leaves a line out of the outline and puts it back, with Undo and Redo for each tap", () => {
      redraw([["M100 700V100H500V700H100", "a"], ["M90 710V90H510V710H90", "b"], ["M100 700V780H500V700", "a"]]);
      startCleaningUp(actions);
      const bottom = () => {
        const all = preview()!.children.filter((c) => c.className === "Path" && (c as paper.Path).closed && c.bounds.x > 95 && c.bounds.x < 105 && c.bounds.width > 390 && c.bounds.width < 405);
        return Math.max(...all.map((c) => Math.round(c.bounds.bottom)));
      };
      expect(bottom()).toBe(780);
      tapAt(300, 780);
      expect(bottom()).toBe(700);
      tapAt(300, 780);
      expect(bottom()).toBe(780);
      expect(step(undoCleanUp)).toBe(true);
      expect(bottom()).toBe(700);
      expect(step(undoCleanUp)).toBe(true);
      expect(bottom()).toBe(780);
      expect(step(redoCleanUp)).toBe(true);
      expect(canRedoCleanUp()).toBe(true);
      expect(bottom()).toBe(700);

      press(tab().actions[1]);
      expect(newLine("Front", "a")!.bounds.bottom).toBeCloseTo(700, 0);
      // The line left out is as it was.
      expect(lines("Front").some((l) => !l.closed && Math.round(l.bounds.bottom) === 780)).toBe(true);
    });

    it("joins a gap too wide to fill by itself, from one loose end to the other", () => {
      withGap(200);
      startCleaningUp(actions);
      expect(rowOf("Front").textContent).toContain("Couldn't close 8");
      expect(rings()).toHaveLength(2);
      tapAt(203, 702);
      expect(body().textContent).toContain("Now select the end");
      tapAt(398, 699);
      expect(rowOf("Front").textContent).not.toContain("Couldn't close");
      expect(rings()).toHaveLength(0);
      expect(step(undoCleanUp)).toBe(true);
      expect(rings()).toHaveLength(2);
      expect(rowOf("Front").textContent).toContain("Couldn't close 8");
      step(redoCleanUp);

      press(tab().actions[1]);
      const { bounds, area } = newLine("Front", "a")!;
      expect([bounds.x, bounds.y, bounds.width, bounds.height].map(Math.round)).toEqual([100, 100, 400, 600]);
      expect(Math.abs(area)).toBeCloseTo(240000, -2);
    });

    it("joins two ends that are both under a finger", () => {
      withGap(80);
      startCleaningUp(actions);
      handleCleanUpTap(new scope.Point(262, 700), 100);
      handleCleanUpTap(new scope.Point(338, 700), 100);
      expect(rowOf("Front").textContent).not.toContain("Couldn't close");
      expect(undoCleanUp() && isCleaningUp()).toBe(true);
    });

    it("lets go of a loose end tapped again", () => {
      withGap(200);
      startCleaningUp(actions);
      tapAt(200, 700);
      tapAt(200, 700);
      expect(body().textContent).toContain("Red rings are loose ends");
      // Nothing was joined: Undo only closes it.
      expect(undoCleanUp() && isCleaningUp()).toBe(false);
    });

    it("points out the loose ends of a piece no size closes, and lists it once they're joined", () => {
      redraw([["M200 700H100V100H500V700H400", "a"]]);
      startCleaningUp(actions);
      expect(names()).toEqual(["Back"]);
      expect(rings()).toHaveLength(2);
      tapAt(200, 700);
      tapAt(400, 700);
      expect(names().sort()).toEqual(["Back", "Piece 1"]);
    });

    it("gets a size that stops at the lengthen line back to the whole piece, keeping what's ticked", () => {
      redraw([["M100 400V100H500V400", "a"], ["M100 400H500", "a"], ["M100 400V700H200", "a"], ["M400 700H500V400", "a"], ["M510 90H90V710H510V90", "b"]]);
      startCleaningUp(actions);
      press(rowOf("Back").querySelector(".edit-clean-up-tick input"));
      tapAt(300, 400);
      expect(rings()).toHaveLength(2);
      tapAt(200, 700);
      tapAt(400, 700);
      expect(names().filter((n) => n !== "Back")).toHaveLength(1);
      expect(rowOf("Back").querySelector<HTMLInputElement>(".edit-clean-up-tick input")!.checked).toBe(false);
      press(tab().actions[1]);
      expect(newLine("Front", "a")!.bounds.height).toBeCloseTo(600, 0);
      expect(lines("Front").filter((l) => !l.closed).map((l) => Math.round(l.bounds.top))).toEqual([400]);
      expect(lines("Back").every((l) => !l.closed)).toBe(true);
    });

    /** Front in size 8 stopping at a line across it, which is drawn twice in each size: the hem below has a gap. */
    const withCopies = () => redraw([
      ["M100 400V100H500V400", "a"], ["M100 400V700H200", "a"], ["M400 700H500V400", "a"], ["M510 90H90V710H510V90", "b"],
      ["M100 400H500", "a"], ["M100 400.5H500", "a"], ["M90 400H510", "b"], ["M90 401H510", "b"],
      // Neither is a copy: one is only a short mark on it, the other beside it.
      ["M250 400H300", "b"], ["M100 406H500", "b"],
    ]);
    const leftOutLines = () => preview()!.children.filter((c) => c.className === "Path" && !(c as paper.Path).closed && c.bounds.height < 2 && c.bounds.width > 40 && Math.abs(c.bounds.y - 400) < 10).length;

    it("leaves out the copies of a line on top of each other too, in every size", () => {
      withCopies();
      startCleaningUp(actions);
      const before = [names(), rings().length, body().textContent];
      tapAt(300, 400);
      expect(leftOutLines()).toBe(4);
      // No copy is used in its place: size 8 is open now, at its hem.
      expect(body().textContent).toContain("Couldn't close 8");
      expect(rings()).toHaveLength(2);
      tapAt(300, 400);
      expect(leftOutLines()).toBe(0);
      expect([names(), rings().length, body().textContent]).toEqual(before);
    });

    it("leaves the copies alone in sizes that are hidden", () => {
      withCopies();
      startCleaningUp(actions);
      press([...body().querySelectorAll("button")].find((b) => b.textContent!.trim() === "10")!);
      tapAt(300, 400);
      expect(leftOutLines()).toBe(2);
    });

    it("leaves out a line drawn dash by dash as a whole", () => {
      const dashes: [string, string][] = Array.from({ length: 20 }, (_, i) => [`M${102 + i * 20} 780h15`, "a"]);
      redraw([["M100 700V100H500V700H100", "a"], ["M90 710V90H510V710H90", "b"], ["M100 700V780", "a"], ["M500 700V780", "a"], ...dashes]);
      startCleaningUp(actions);
      tapAt(309, 780);
      press(tab().actions[1]);
      expect(newLine("Front", "a")!.bounds.bottom).toBeCloseTo(700, 0);
      expect(lines("Front").filter((l) => Math.round(l.bounds.bottom) === 780 && l.length < 16)).toHaveLength(20);
    });
  });

  it("says so when no outline closes", () => {
    scope.project.layers.forEach((l) => l.removeChildren());
    scope.project.layers.find((l) => l.name === "Front")!.activate();
    line("M100 100H500", "a");
    startCleaningUp(actions);
    expect(rows()).toHaveLength(0);
    expect(body().textContent).toContain("Couldn't find an outline that closes");
  });

  it("says so when the outlines are clean already", () => {
    startCleaningUp(actions);
    press(tab().actions[1]);
    startCleaningUp(actions);
    expect(rows()).toHaveLength(0);
    expect(body().textContent).toContain("no outlines to clean up");
  });
});
